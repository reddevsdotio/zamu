// Command reports (M11, PM-80). A server with usage analytics on says so in a header of every answer
// (x-zamu-usage: on). For a login on such a server, zamu stores one report per command in
// $XDG_STATE_HOME/zamu/usage.json: which command, which flags, how it ended and how long it took, never
// a flag's value or a text. The next command that reaches the server sends them, next to its own work.
// When an answer comes without the header, the login's reports are deleted and none are written.
//
// None of this may fail a command, slow it down or print anything. Errors are dropped here, and the
// command waits at most USAGE_GRACE_MS after its end for what is still running.
//
// Reports belong to a server and a key, so each is recorded for the member who ran the command. Several
// zamu processes share the file: every change happens under its lock, and one process at a time sends a
// login's reports.
import { randomBytes } from 'node:crypto';
import { readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { ORPCError } from '@orpc/client';
import {
  CLI_USAGE_FILE_NAME,
  CliStoredReport,
  CliUsageFile,
  type CliUsageLogin,
  MAX_CLI_COMMAND_REPORTS,
  MAX_CLI_STORED_REPORTS,
  USAGE_HEADER,
  USAGE_HEADER_ON,
  USAGE_WORD_PATTERN,
} from '@zamu/contracts';
import { type ApiClient, CLI_VERSION, isNetworkFailure, NoAnswerError, type RequestObserver } from './client';
import { type FileIo, stateDir, withLock, writeAtomically } from './files';
import { commandPath, type Invocation, taskArgument } from './invocation';
import type { CliIo } from './io';
import type { RequestSource } from './source';

/** How long a command that has ended waits for its report to be stored and earlier ones to be sent. */
export const USAGE_GRACE_MS = 300;

/** The file's lock is held for one read and one write, so an older lock was left by a killed process. */
const USAGE_LOCK_STALE_MS = 5_000;

/** The login a report belongs to. The key is named by its fingerprint. */
export interface ReportLogin {
  url: string;
  keyId: string;
}

/** How a command ended, from main(). */
export interface CommandEnd {
  invocation: Invocation;
  exitCode: number;
  code: string | null;
  queued: boolean;
  source: () => Promise<RequestSource>;
  /** The login the command used, or would have used. Null when that is not certain. */
  login: () => Promise<ReportLogin | null>;
}

type ObservedClient = (observer: RequestObserver) => Promise<ApiClient>;

const same = (a: ReportLogin, b: ReportLogin) => a.url === b.url && a.keyId === b.keyId;

// ---------------------------------------------------------------------------
// The file
// ---------------------------------------------------------------------------

export function usagePath(io: FileIo): string {
  return join(stateDir(io), CLI_USAGE_FILE_NAME);
}

/** The stored logins. Unreadable content counts as none; a file from a newer zamu throws, so it stays. */
async function readUsage(io: FileIo): Promise<CliUsageLogin[]> {
  const text = await readFile(usagePath(io), 'utf8').catch(() => null);
  if (text === null) return [];
  let json: unknown;
  try {
    json = JSON.parse(text);
  } catch {
    return [];
  }
  const version = (json as { version?: unknown } | null)?.version;
  if (typeof version === 'number' && version > 1) throw new Error('usage.json is from a newer zamu');
  return CliUsageFile.safeParse(json).data?.logins ?? [];
}

/** Drops the oldest reports of all logins together until MAX_CLI_STORED_REPORTS are left. */
function withinLimit(logins: CliUsageLogin[]): CliUsageLogin[] {
  const all = logins.flatMap((login) => login.reports);
  if (all.length <= MAX_CLI_STORED_REPORTS) return logins;
  const oldest = all
    .sort((a, b) => Date.parse(a.at) - Date.parse(b.at))
    .slice(0, all.length - MAX_CLI_STORED_REPORTS);
  const dropped = new Set(oldest.map((report) => report.id));
  return logins.map((login) => ({
    ...login,
    reports: login.reports.filter((report) => !dropped.has(report.id)),
  }));
}

/** Changes the file under its lock. No logins left removes it. */
async function changeUsage(io: FileIo, change: (logins: CliUsageLogin[]) => CliUsageLogin[]): Promise<void> {
  const path = usagePath(io);
  await withLock(
    path,
    async () => {
      const next = withinLimit(change(await readUsage(io)));
      if (next.length === 0) await rm(path, { force: true });
      else await writeAtomically(path, { version: 1, logins: next } satisfies CliUsageFile);
    },
    { staleMs: USAGE_LOCK_STALE_MS, waitMs: USAGE_GRACE_MS },
  );
}

/** Deletes the reports of logins zamu no longer has: nothing could send them. Never throws. */
export async function forgetReports(io: FileIo, gone: readonly ReportLogin[]): Promise<void> {
  try {
    const stored = await readUsage(io);
    if (!stored.some((login) => gone.some((other) => same(login, other)))) return;
    await changeUsage(io, (logins) => logins.filter((login) => !gone.some((other) => same(login, other))));
  } catch {
    // The limit on the file keeps what stays behind small.
  }
}

// ---------------------------------------------------------------------------
// One invocation
// ---------------------------------------------------------------------------

/** A login this invocation sent requests for. */
interface WatchedLogin extends ReportLogin {
  /** What the last answer said; null before one said anything. */
  on: boolean | null;
  makeClient: ObservedClient;
  sending: Promise<void> | null;
  /** Ends the sending: the command is over, or the server doesn't answer. */
  stop: AbortController;
}

/**
 * Whether the server records usage, from one answer. Null when the answer doesn't tell: a proxy in front
 * of a server that is down answers 5xx without the header, and a server refuses a key it doesn't know
 * with 401, so a report stored for that key could never be sent.
 */
function usageOn(response: Response): boolean | null {
  if (response.headers.get(USAGE_HEADER) === USAGE_HEADER_ON) return response.status === 401 ? null : true;
  return response.status >= 500 ? null : false;
}

export class UsageReporter {
  readonly #io: CliIo;
  readonly #started = performance.now();
  readonly #logins: WatchedLogin[] = [];
  /** How often each request of the command was sent, by method and address. */
  #sent = new Map<string, number>();
  #timedOut = false;
  #ended = false;

  constructor(io: CliIo) {
    this.#io = io;
  }

  /** The observer for a client of `login`. `makeClient` builds the client that sends its reports. */
  watch(login: ReportLogin, makeClient: ObservedClient): RequestObserver {
    let watched = this.#logins.find((other) => same(other, login));
    if (!watched) {
      watched = { ...login, on: null, makeClient, sending: null, stop: new AbortController() };
      this.#logins.push(watched);
    }
    const state = watched;
    const answered = (response: Response) => {
      state.on = usageOn(response) ?? state.on;
    };
    return {
      answered,
      sent: (request) => {
        const name = `${request.method} ${request.url}`;
        if (!this.#ended) this.#sent.set(name, (this.#sent.get(name) ?? 0) + 1);
        state.sending ??= this.#send(state, { answered });
      },
      failed: (error) => {
        if (!isNetworkFailure(error)) return;
        if (!this.#ended && (error as Error).cause instanceof NoAnswerError) this.#timedOut = true;
        state.stop.abort();
      },
    };
  }

  /** The offline queue sent its writes: requests so far were not the command's own. */
  replayed(): void {
    this.#sent = new Map();
  }

  /** The command failed. Requests from here on only look up details for the message. */
  failed(): void {
    this.#ended = true;
  }

  /** The login of the first request, for zamu login, which uses one that is not stored yet. */
  firstLogin(): ReportLogin | null {
    return this.#logins[0] ?? null;
  }

  /** Stores the report and lets the sending finish, for at most USAGE_GRACE_MS. Never throws. */
  async finish(end: CommandEnd): Promise<void> {
    const durationMs = Math.round(performance.now() - this.#started);
    let timer: NodeJS.Timeout | undefined;
    const limit = new Promise<void>((resolve) => {
      timer = setTimeout(resolve, USAGE_GRACE_MS);
    });
    const storing = this.#store(end, durationMs).catch(() => {});
    await Promise.race([Promise.all([storing, ...this.#logins.map((login) => login.sending)]), limit]);
    clearTimeout(timer);
    for (const login of this.#logins) login.stop.abort();
  }

  async #store(end: CommandEnd, durationMs: number): Promise<void> {
    const stored = await readUsage(this.#io);
    // The usual case of a server that records nothing: no file, and nothing to do.
    if (stored.length === 0 && !this.#logins.some((login) => login.on)) return;
    const login = await end.login();
    const isOn = (one: ReportLogin) =>
      this.#logins.find((other) => same(other, one))?.on ??
      stored.find((other) => same(other, one))?.on ??
      false;
    const report = login && isOn(login) ? await this.#report(end, durationMs) : null;
    const off = this.#logins.filter((one) => one.on === false && stored.some((other) => same(other, one)));
    if (!report && off.length === 0) return;
    await changeUsage(this.#io, (logins) => {
      const kept = logins.filter((one) => !off.some((other) => same(other, one)));
      if (!report || !login) return kept;
      const reports = [...(kept.find((one) => same(one, login))?.reports ?? []), report];
      const { url, keyId } = login;
      return [...kept.filter((one) => !same(one, login)), { url, keyId, on: true, reports }];
    });
  }

  /** The report, or null when the server would refuse it: one bad report fails the whole batch. */
  async #report(end: CommandEnd, durationMs: number): Promise<CliStoredReport | null> {
    const { invocation, exitCode, code, queued } = end;
    const { machine, branch } = await end.source();
    const { unknown } = invocation;
    const report = CliStoredReport.safeParse({
      id: randomBytes(6).toString('hex'),
      command: commandPath(invocation),
      flags: invocation.flags,
      unknown: unknown !== null && USAGE_WORD_PATTERN.test(unknown) ? unknown : null,
      task: taskArgument(invocation),
      exitCode,
      code,
      durationMs,
      attempts: Math.min(1_000, Math.max(0, ...this.#sent.values())),
      queued,
      timedOut: this.#timedOut,
      at: new Date(this.#io.now?.() ?? Date.now()).toISOString(),
      version: CLI_VERSION,
      machine,
      branch,
    });
    return report.data ?? null;
  }

  /**
   * Sends the reports stored for `login`, oldest first. Its own lock keeps a second process from sending
   * the same ones; that process skips them. Never throws.
   */
  async #send(login: WatchedLogin, observer: RequestObserver): Promise<void> {
    try {
      const path = usagePath(this.#io);
      const waiting = async () =>
        (await readUsage(this.#io)).find((other) => same(other, login))?.reports ?? [];
      if ((await waiting()).length === 0) return;
      await withLock(
        `${path}.${login.keyId}`,
        async () => {
          const reports = await waiting();
          for (let start = 0; start < reports.length; start += MAX_CLI_COMMAND_REPORTS) {
            const batch = reports.slice(start, start + MAX_CLI_COMMAND_REPORTS);
            await this.#sendBatch(login, observer, batch);
            const sent = new Set(batch.map((report) => report.id));
            await changeUsage(this.#io, (logins) =>
              logins.map((one) => ({ ...one, reports: one.reports.filter(({ id }) => !sent.has(id)) })),
            );
          }
        },
        // Don't wait: whoever holds it is sending these reports.
        { waitMs: -1 },
      );
    } catch {
      // Not sent: the reports stay for the next command.
    }
  }

  /** Resolves when the reports are done with: stored, or refused (4xx), which a retry can't change. */
  async #sendBatch(
    login: WatchedLogin,
    observer: RequestObserver,
    batch: readonly CliStoredReport[],
  ): Promise<void> {
    const { signal } = login.stop;
    const client = await login.makeClient(observer);
    signal.throwIfAborted();
    const stopped = new Promise<never>((_, reject) => {
      signal.addEventListener('abort', () => reject(signal.reason), { once: true });
    });
    const reports = batch.map(({ id: _id, ...report }) => report);
    const sending = client.usage.recordCli({ reports }, { signal });
    try {
      await Promise.race([sending, stopped]);
    } catch (error) {
      if (!(error instanceof ORPCError) || error.status < 400 || error.status >= 500) throw error;
    }
  }
}
