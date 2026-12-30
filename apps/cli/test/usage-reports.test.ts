// Command reports end to end (M11, PM-80), in-process against the real /api/v1 handler on a throwaway
// database with the dev seed: one handler with usage analytics on and one with it off. Covers what a
// report holds and never holds, when it is stored, sent, kept and deleted, that the command doesn't
// wait for it, and several zamu processes at once.
import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import {
  type CliStoredReport,
  CliUsageFile,
  MAX_CLI_STORED_REPORTS,
  parseCliOutput,
  problem,
} from '@zamu/contracts';

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { usageEvent } from '../../../packages/db/src/index';
import { createTestDatabase, type TestDatabase } from '../../../packages/db/test/index';
import { createApiFetchHandler } from '../../web/src/server/api/handler';
import { createServerContext, type ServerContext } from '../../web/src/server/context';
import { seedDevData } from '../../web/src/server/seed';
import { NoAnswerError, networkFailure } from '../src/client';
import { keyFingerprint } from '../src/context';
import type { CliIo, FetchLike } from '../src/io';
import { main } from '../src/main';
import { USAGE_GRACE_MS, usagePath } from '../src/usage-reports';

const URL = 'http://zamu.test';
const SECRET = 'test-secret-test-secret-test-secret-0123';
const run = promisify(execFile);

let database: TestDatabase;
let server: ServerContext;
/** The server with usage analytics on, and the same one with it off. */
let on: FetchLike;
let off: FetchLike;
let home: string;
const keys = {} as { agent: string; admin: string };

interface Options {
  fetch?: FetchLike;
  key?: string | null;
  env?: Record<string, string>;
}

function ioFor({ fetch = on, key = keys.agent, env = {} }: Options, out: string[], err: string[]): CliIo {
  return {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => '',
    env: {
      ZAMU_URL: URL,
      ...(key ? { ZAMU_KEY: key } : {}),
      ZAMU_MACHINE: 'build-box',
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
      ...env,
    },
    homeDir: home,
    cwd: home,
    isTTY: false,
    fetch,
  };
}

async function zamu(args: string[], options: Options = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(args, ioFor(options, out, err));
  return { code, stdout: out.join(''), stderr: err.join('') };
}

const path = () => usagePath({ env: { XDG_STATE_HOME: join(home, 'state') }, homeDir: home });
const fileText = () => readFile(path(), 'utf8').catch(() => null);

async function logins() {
  const text = await fileText();
  return text === null ? [] : CliUsageFile.parse(JSON.parse(text)).logins;
}

/** Every stored report, oldest first per login. */
async function reports(): Promise<CliStoredReport[]> {
  return (await logins()).flatMap((login) => login.reports);
}

/** The one report the file holds. */
async function onlyReport(): Promise<CliStoredReport> {
  const all = await reports();
  expect(all).toHaveLength(1);
  return all[0] as CliStoredReport;
}

/** The cli events the server stored, in the order they happened. */
async function events() {
  await server.usage.flush();
  const rows = await database.db.select().from(usageEvent);
  return rows
    .filter((row) => row.kind === 'cli')
    .sort((a, b) => a.occurredAt.getTime() - b.occurredAt.getTime());
}

/** The server, with `answer` in place of the route that takes reports. */
function ingest(answer: (request: Request) => Promise<Response>): FetchLike {
  return (request) => (request.url.endsWith('/usage/cli') ? answer(request) : on(request));
}
const refused = () => Promise.reject(networkFailure(new Error('connect ECONNREFUSED 127.0.0.1:3000')));

/** A report as the file holds it, for tests that start from a full file. */
function stored(index: number, over: Partial<CliStoredReport> = {}): CliStoredReport {
  return {
    id: `report-${String(index).padStart(4, '0')}`,
    command: 'whoami',
    flags: [],
    unknown: null,
    task: null,
    exitCode: 0,
    code: null,
    durationMs: 1,
    attempts: 1,
    queued: false,
    timedOut: false,
    at: new Date(Date.now() - 3_600_000 + index * 1000).toISOString(),
    version: '0.17.0',
    machine: 'build-box',
    branch: null,
    ...over,
  };
}

async function writeReports(list: CliStoredReport[], key = keys.agent) {
  await mkdir(join(home, 'state', 'zamu'), { recursive: true });
  const login = { url: URL, keyId: keyFingerprint(key), on: true, reports: list };
  await writeFile(path(), JSON.stringify({ version: 1, logins: [login] }));
}

async function newTask(): Promise<string> {
  const { stdout } = await zamu(['tasks', 'create', '--project', 'PAY', 'Report', '--ac', 'One', '--json'], {
    fetch: off,
  });
  return parseCliOutput(JSON.parse(stdout), 'tasks.create').data.key;
}

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_cli_usage' });
  database.pool.on('error', () => {});
  server = createServerContext({
    DATABASE_URL: database.url,
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: URL,
    PUBLIC_URL: URL,
    USAGE_ANALYTICS: 'on',
  });
  on = createApiFetchHandler(server);
  const { usage: _usage, ...without } = server;
  off = createApiFetchHandler(without);
  const seeded = await seedDevData(server, { planning: true });
  keys.agent = seeded.agentKey;
  keys.admin = seeded.adminKey;
}, 60_000);

afterAll(async () => {
  await server?.usage.stop();
  await server?.pool.end();
  await database?.drop();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'zamu-usage-'));
  await server.usage.flush();
  await database.db.delete(usageEvent);
  return () => rm(home, { recursive: true, force: true });
});

describe('what a report holds', () => {
  it('stores the command, its flags and task, how it ended and how long it took', async () => {
    const before = Date.now();
    const result = await zamu(['tasks', 'show', 'pay-1', '--brief', '--json']);
    expect(result.code).toBe(0);
    const report = await onlyReport();
    expect(report).toEqual({
      id: expect.stringMatching(/^[0-9a-f]{12}$/),
      command: 'tasks show',
      flags: ['--brief', '--json'],
      unknown: null,
      task: 'PAY-1',
      exitCode: 0,
      code: null,
      durationMs: expect.any(Number),
      attempts: 1,
      queued: false,
      timedOut: false,
      at: expect.any(String),
      version: '0.0.0-dev',
      machine: 'build-box',
      branch: null,
    });
    expect(Date.parse(report.at)).toBeGreaterThanOrEqual(before);
    expect(await logins()).toMatchObject([{ url: URL, keyId: keyFingerprint(keys.agent), on: true }]);
    expect(await fileText()).not.toContain(keys.agent);
  });

  it('stores the code of a refusal and nothing that was written', async () => {
    const key = await newTask();
    const result = await zamu([
      ...['--workspace=northwind-secret', 'task', 'update', key, '--status', 'in_review'],
      ...['--title', 'Secret title', '--body=Secret body', '--add-label', 'secret-label'],
      ...['--waive-dod', '1', '--reason', 'secret reason'],
    ]);
    // The key is for another workspace than the one named.
    expect(result.code).toBe(4);
    expect(await onlyReport()).toMatchObject({
      command: 'tasks update',
      flags: [
        ...['--workspace', '--status', '--title', '--body', '--add-label'],
        ...['--waive-dod', '--reason'],
      ],
      task: key,
      exitCode: 4,
      code: 'WORKSPACE_MISMATCH',
      attempts: 1,
    });
    expect((await fileText())?.toLowerCase()).not.toMatch(/secret|in_review/);

    await zamu(['tasks', 'update', key, '--status', 'done'], { fetch: ingest(refused) });
    expect((await reports())[1]).toMatchObject({ exitCode: 1, code: 'OPEN_ITEMS', flags: ['--status'] });
  });

  it('leaves out arguments that are not a task key, also when they look like one', async () => {
    await zamu(['search', 'PAY-1'], { fetch: ingest(refused) });
    await zamu(['comments', 'add', 'PAY-1', 'Secret comment about PAY-2'], { fetch: ingest(refused) });
    await zamu(['tasks', 'archive', 'PAY-9001,PAY-9002'], { fetch: ingest(refused) });
    await zamu(['waves', 'put', 'Secret milestone', 'none', 'PAY-1'], { fetch: ingest(refused) });
    await zamu(['tasks', 'show', 'Secret words'], { fetch: ingest(refused) });
    expect((await reports()).map(({ command, task }) => [command, task])).toEqual([
      ['search', null],
      ['comments add', 'PAY-1'],
      ['tasks archive', 'PAY-9001'],
      ['waves put', 'PAY-1'],
      ['tasks show', null],
    ]);
    expect(await fileText()).not.toMatch(/secret/i);
  });

  it('names an unknown command or flag only when it is a plain word', async () => {
    await writeReports([]);
    const unknown = [
      ['tasks', 'finish', 'PAY-1'],
      ['frobnicate'],
      ['Fix the Secret bug'],
      [`a${'b'.repeat(32)}`],
      ['inbox', 'clear'],
      ['tasks', 'update', 'PAY-1', '--state=secret'],
      ['tasks', 'update', '--state', 'PAY-2', 'PAY-1'],
      ['tasks', 'list', '--Secret_Thing', 'x'],
      ['tasks', 'list', '-z'],
    ];
    for (const args of unknown) expect((await zamu(args)).code).toBe(1);
    expect((await reports()).map((r) => [r.command, r.code, r.unknown, r.task])).toEqual([
      ['tasks', 'UNKNOWN_COMMAND', 'finish', null],
      ['zamu', 'UNKNOWN_COMMAND', 'frobnicate', null],
      ['zamu', 'UNKNOWN_COMMAND', null, null],
      ['zamu', 'UNKNOWN_COMMAND', null, null],
      ['inbox', 'UNKNOWN_COMMAND', 'clear', null],
      ['tasks update', 'UNKNOWN_FLAG', 'state', 'PAY-1'],
      // PAY-2 could be the value of the flag zamu doesn't know.
      ['tasks update', 'UNKNOWN_FLAG', 'state', null],
      ['tasks list', 'UNKNOWN_FLAG', null, null],
      ['tasks list', 'UNKNOWN_FLAG', 'z', null],
    ]);
    expect((await reports()).every((report) => report.attempts === 0)).toBe(true);
    expect(await fileText()).not.toMatch(/secret/i);
  });

  it('reports help, the version and other usage errors, which reach no server', async () => {
    await writeReports([]);
    for (const args of [
      ['tasks', 'update', '--help'],
      ['help', 'tasks'],
      ['--version'],
      ['--json', 'tasks', 'show'],
      ['queue', '--json'],
      [],
    ]) {
      await zamu(args);
    }
    expect((await reports()).map((r) => [r.command, r.flags, r.exitCode, r.code, r.unknown])).toEqual([
      ['tasks update', ['--help'], 0, null, null],
      ['help', [], 0, null, null],
      ['zamu', ['--version'], 0, null, null],
      ['zamu', [], 1, 'UNKNOWN_FLAG', 'json'],
      ['queue', ['--json'], 0, null, null],
      ['zamu', [], 1, 'BAD_REQUEST', null],
    ]);
  });
});

describe('when reports are sent', () => {
  it('sends them with the next command, as events of the member who ran them', async () => {
    const key = await newTask();
    await zamu(['tasks', 'update', key, '--status', 'done'], { env: { ZAMU_MACHINE: 'kaggia' } });
    await zamu(['tasks', 'finish']);
    await zamu(['tasks', 'show', key, '--titel', 'x']);
    expect(await events()).toEqual([]);

    expect((await zamu(['whoami'])).code).toBe(0);
    const sent = await events();
    expect(sent.map((event) => [event.name, event.status, event.code, event.taskKey])).toEqual([
      ['tasks update', 1, 'OPEN_ITEMS', key],
      ['tasks', 1, 'UNKNOWN_COMMAND', null],
      ['tasks show', 1, 'UNKNOWN_FLAG', key],
    ]);
    expect(sent[0]).toMatchObject({
      client: 'cli',
      clientVersion: '0.0.0-dev',
      machine: 'kaggia',
      props: { flags: ['--status'], unknown: null, attempts: 1, queued: false, timedOut: false },
    });
    const me = await zamu(['whoami', '--json'], { fetch: off });
    const { user } = parseCliOutput(JSON.parse(me.stdout), 'whoami').data;
    expect(new Set(sent.map((event) => event.actorId))).toEqual(new Set([user.id]));
    expect(sent[0]?.onBehalfOfId).not.toBeNull();
  });

  it('leaves only its own report behind, and sends more than one request can hold', async () => {
    await writeReports(Array.from({ length: 150 }, (_, i) => stored(i)));
    await zamu(['projects', 'list']);
    expect(await onlyReport()).toMatchObject({ command: 'projects list' });
    expect(await events()).toHaveLength(150);
    // No lock or temporary file stays.
    expect((await readdir(join(home, 'state', 'zamu'))).filter((name) => name.startsWith('usage'))).toEqual([
      'usage.json',
    ]);
  });

  it("sends each key's reports with that key only", async () => {
    await zamu(['projects', 'list'], { key: keys.agent });
    await zamu(['whoami'], { key: keys.admin });
    expect(await events()).toEqual([]);
    expect(await logins()).toHaveLength(2);
    await zamu(['whoami'], { key: keys.admin });
    expect((await events()).map((event) => [event.name, event.onBehalfOfId])).toEqual([['whoami', null]]);
  });

  it('keeps them when the server does not answer, or answers 5xx', async () => {
    const list = [stored(1), stored(2)];
    await writeReports(list);
    const gateway = async () => new Response('<h1>Bad gateway</h1>', { status: 502 });
    for (const answer of [refused, gateway]) {
      const result = await zamu(['whoami', '--json'], { fetch: ingest(answer) });
      expect([result.code, result.stderr]).toEqual([0, '']);
    }
    expect((await reports()).map((report) => report.id).slice(0, 2)).toEqual(list.map(({ id }) => id));
    expect(await reports()).toHaveLength(4);
    expect(await events()).toEqual([]);
  });

  it('drops the ones the server refused, which a retry would not change', async () => {
    await writeReports([stored(1)]);
    const answer = async () =>
      Response.json(problem('BAD_REQUEST', 'No'), { status: 400, headers: { 'x-zamu-usage': 'on' } });
    await zamu(['whoami'], { fetch: ingest(answer) });
    expect(await onlyReport()).toMatchObject({ id: expect.not.stringContaining('report-') });
  });

  it('holds at most 200 and drops the oldest', async () => {
    await writeReports(Array.from({ length: MAX_CLI_STORED_REPORTS }, (_, i) => stored(i)));
    await zamu(['tasks', 'finish']);
    const all = await reports();
    expect(all).toHaveLength(200);
    expect(all[0]?.id).toBe('report-0001');
    expect(all.at(-1)).toMatchObject({ command: 'tasks', unknown: 'finish' });
    // The limit covers every login: another key's report pushes out the oldest one too.
    await zamu(['whoami'], { key: keys.admin });
    expect((await logins()).map((login) => login.reports.length)).toEqual([199, 1]);
  });
});

describe('a server that is away', () => {
  it('reports a queued write, and the time-out behind it', async () => {
    await writeReports([]);
    const down = await zamu(['notes', 'add', 'PAY-1', 'Secret note'], { fetch: refused });
    expect(down.code).toBe(7);
    // As client.ts reports a server that takes longer than the limit, without the wait of 5 seconds.
    const silent: FetchLike = () => Promise.reject(networkFailure(new NoAnswerError(5_000)));
    expect((await zamu(['tasks', 'show', 'PAY-1'], { fetch: silent })).code).toBe(5);
    expect(await reports()).toMatchObject([
      { command: 'notes add', exitCode: 7, code: null, queued: true, timedOut: false, attempts: 1 },
      // The note went first and got no answer, so the command's own request was never sent.
      { command: 'tasks show', exitCode: 5, code: 'INTERNAL_SERVER_ERROR', timedOut: true, attempts: 0 },
    ]);
    expect(await fileText()).not.toMatch(/secret/i);
  });

  it('marks a real time-out of 5 seconds', async () => {
    await writeReports([stored(1)]);
    const started = performance.now();
    const result = await zamu(['tasks', 'show', 'PAY-1'], { fetch: () => new Promise(() => {}) });
    expect(result.code).toBe(5);
    expect(performance.now() - started).toBeLessThan(6_500);
    expect((await reports())[1]).toMatchObject({ command: 'tasks show', timedOut: true, attempts: 1 });
  });

  it("counts the command's own request, not the queued writes sent before it", async () => {
    const key = await newTask();
    await writeReports([]);
    await zamu(['tasks', 'update', key, '--check-ac', '1'], { fetch: refused });
    await zamu(['tasks', 'update', key, '--uncheck-ac', '1'], { fetch: refused });
    const result = await zamu(['tasks', 'update', key, '--check-ac', '1'], { fetch: ingest(refused) });
    expect(result.stderr).toContain('Sent: ');
    expect((await reports()).map(({ attempts, queued }) => [attempts, queued])).toEqual([
      [1, true],
      // The first write was tried again and got no answer, so this one was queued without a request.
      [0, true],
      [1, false],
    ]);
  });
});

describe('the time a command takes', () => {
  it('gives the sending up 300 ms after the command ended, and keeps the reports', async () => {
    await writeReports([stored(1)]);
    let signal: AbortSignal | undefined;
    let printed = 0;
    const hanging = ingest((request) => {
      signal = request.signal;
      return new Promise(() => {});
    });
    const out: string[] = [];
    const io = ioFor({ fetch: hanging }, out, []);
    io.stdout = () => {
      printed = performance.now();
    };
    expect(await main(['whoami'], io)).toBe(0);
    const waited = performance.now() - printed;
    expect(waited).toBeGreaterThan(USAGE_GRACE_MS - 50);
    expect(waited).toBeLessThan(USAGE_GRACE_MS + 500);
    expect(signal?.aborted).toBe(true);
    expect((await reports()).map((report) => report.command)).toEqual(['whoami', 'whoami']);
    expect((await reports())[0]?.id).toBe('report-0001');
  });

  it('sends next to the command, not before or after it', async () => {
    await writeReports([stored(1)]);
    let asked = () => {};
    const reportsAsked = new Promise<void>((done) => {
      asked = done;
    });
    // The server answers the command only once the reports have arrived.
    const fetch: FetchLike = async (request) => {
      if (request.url.endsWith('/usage/cli')) asked();
      else await reportsAsked;
      return on(request);
    };
    expect((await zamu(['tasks', 'show', 'PAY-1'], { fetch })).code).toBe(0);
    expect(await events()).toHaveLength(1);
  });

  it('stops sending at once when the server does not answer the command', async () => {
    await writeReports([stored(1)]);
    let signal: AbortSignal | undefined;
    let asked = () => {};
    const reportsAsked = new Promise<void>((done) => {
      asked = done;
    });
    const fetch: FetchLike = async (request) => {
      if (!request.url.endsWith('/usage/cli')) return reportsAsked.then(refused);
      signal = request.signal;
      asked();
      return new Promise(() => {});
    };
    let printed = 0;
    const io = ioFor({ fetch }, [], []);
    io.stderr = () => {
      printed = performance.now();
    };
    expect(await main(['tasks', 'show', 'PAY-1'], io)).toBe(5);
    expect(performance.now() - printed).toBeLessThan(USAGE_GRACE_MS - 50);
    expect(signal?.aborted).toBe(true);
    expect(await reports()).toHaveLength(2);
  });
});

describe('a server that records nothing', () => {
  it('gets no report, and nothing is written', async () => {
    await zamu(['whoami'], { fetch: off });
    await zamu(['tasks', 'finish'], { fetch: off });
    await zamu(['tasks', 'show', 'PAY-9999'], { fetch: off });
    await zamu(['whoami'], { fetch: refused });
    const names = await readdir(join(home, 'state', 'zamu')).catch(() => []);
    expect(names.filter((name) => name.startsWith('usage'))).toEqual([]);
  });

  it('has its reports deleted when it stops sending the header, and other logins keep theirs', async () => {
    await zamu(['whoami'], { key: keys.agent });
    await zamu(['whoami'], { key: keys.admin });
    expect(await logins()).toHaveLength(2);
    await zamu(['whoami'], { key: keys.agent, fetch: off });
    expect(await logins()).toMatchObject([{ keyId: keyFingerprint(keys.admin), reports: [{}] }]);
    await zamu(['tasks', 'finish'], { key: keys.agent, fetch: off });
    expect(await reports()).toHaveLength(1);
    await zamu(['whoami'], { key: keys.admin, fetch: off });
    expect(await fileText()).toBeNull();
    expect(await events()).toEqual([]);
  });

  it('prints the same, byte for byte, as one that records', async () => {
    for (const args of [
      ['tasks', 'show', 'PAY-1', '--json'],
      ['tasks', 'show', 'PAY-9999', '--json'],
      ['tasks', 'finish', '--json'],
      ['tasks', 'list', '--project', 'PAY'],
    ]) {
      const [recorded, plain] = [await zamu(args), await zamu(args, { fetch: off })];
      const comparable = (text: string) => text.replace(/"requestId":"[^"]+"|Request id: \S+/g, 'request');
      expect(comparable(recorded.stdout)).toBe(comparable(plain.stdout));
      expect(comparable(recorded.stderr)).toBe(comparable(plain.stderr));
      expect(recorded.code).toBe(plain.code);
    }
  });
});

describe('logins and files', () => {
  it('stores the report of zamu login, uses the stored login for commands that reach no server, and forgets at logout', async () => {
    const login = await zamu(['login', '--key', keys.agent, '--url', URL], { key: null });
    expect(login.code).toBe(0);
    await zamu(['tasks', 'finish'], { key: null });
    expect((await reports()).map((report) => report.command)).toEqual(['login', 'tasks']);
    expect((await zamu(['logout'], { key: null })).code).toBe(0);
    expect(await fileText()).toBeNull();
  });

  it('stores nothing for a key the server does not know', async () => {
    const wrong = `zamu_live_${'x'.repeat(43)}`;
    expect((await zamu(['whoami'], { key: wrong })).code).toBe(2);
    expect(await fileText()).toBeNull();
  });

  it('never fails a command: a file it cannot read starts again, one from a newer zamu stays', async () => {
    await writeReports([]);
    await writeFile(path(), '{ not json');
    expect(await zamu(['whoami'])).toMatchObject({ code: 0, stderr: '' });
    expect(await reports()).toHaveLength(1);

    const newer = JSON.stringify({ version: 2, logins: [] });
    await writeFile(path(), newer);
    expect(await zamu(['whoami'])).toMatchObject({ code: 0, stderr: '' });
    expect(await fileText()).toBe(newer);

    await rm(join(home, 'state'), { recursive: true });
    await writeFile(join(home, 'state'), 'a file where the folder belongs');
    expect(await zamu(['projects', 'list', '--json'])).toMatchObject({ code: 0 });
  });
});

describe('several zamu processes at once', () => {
  it('keeps the report of every command of two processes', async () => {
    const writer = resolve(import.meta.dirname, 'helpers', 'usage-writer.ts');
    const root = resolve(import.meta.dirname, '..', '..', '..');
    const env = { ...process.env, HOME: home, XDG_STATE_HOME: join(home, 'state') };
    await Promise.all(
      ['first', 'second'].map((label) =>
        run(process.execPath, ['--import', 'tsx', writer, '20', label], { cwd: root, env }),
      ),
    );
    const all = await reports();
    expect(all).toHaveLength(40);
    for (const label of ['first', 'second']) {
      const tasks = all.filter((report) => report.machine === label).map((report) => report.task);
      expect(tasks).toEqual(Array.from({ length: 20 }, (_, i) => `PAY-${i + 1}`));
    }
  }, 60_000);

  it('sends each report once when commands run at the same time', async () => {
    await writeReports(Array.from({ length: 20 }, (_, i) => stored(i)));
    await Promise.all(Array.from({ length: 6 }, () => zamu(['projects', 'list'])));
    // The six reports of these commands are stored, or were sent by one that was still at it.
    await zamu(['whoami']);
    const names = (await events()).map((event) => event.name);
    expect(names.filter((name) => name === 'whoami')).toHaveLength(20);
    expect(names.filter((name) => name === 'projects list')).toHaveLength(6);
    expect(await onlyReport()).toMatchObject({ command: 'whoami' });
  });
});
