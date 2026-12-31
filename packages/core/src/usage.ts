// Usage analytics (M11): the recorder every event goes through, what the browser and the CLI send,
// the export and the nightly prune. Whether a server records usage is decided once, by whether the
// host puts an enabled recorder in the context.
//
// Rules:
// - Recording never fails or slows what it records. record() only fills a buffer; writes happen in
//   the background, and their errors go to onError.
// - No event holds content. record() is the one way into usage_event, and it checks every text
//   against the contract's patterns: an optional value that doesn't fit is stored as null, and an
//   event whose name or props don't fit is dropped.
// - Every query filters by the actor's workspace, except the prune.
import {
  isUsageUiValue,
  ListUsageEventsInput,
  ProjectKeyInput,
  parseSourceHeader,
  RecordCliReportsInput,
  RecordUsageEventsInput,
  TaskKeyInput,
  USAGE_CLIENT_TIME_DAYS,
  USAGE_RETENTION_DAYS,
  type UsageClient,
  UsageCode,
  UsageCommand,
  UsageEventPage,
  type UsageKind,
  UsageProcedure,
  type UsageProps,
  UsageRoute,
  UsageUiEventName,
  UsageVersion,
  usagePropsSchemas,
} from '@zamu/contracts';
import { type Db, schema } from '@zamu/db';
import { and, asc, eq, gte, inArray, lt, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Actor, assertUsageReader, authorize } from './authz';
import type { DbContext, UsageContext } from './context';
import { clockNow } from './cycles';
import { Invalid, isForeignKeyViolation, parseInput, UsageOff } from './errors';

const { usageEvent } = schema;

const DAY_MS = 86_400_000;
const MAX_INTEGER = 2_147_483_647;

/** The recorder writes this often, or as soon as it holds this many events. */
export const USAGE_FLUSH_MS = 2_000;
export const USAGE_FLUSH_SIZE = 100;
/** Events held while the database is slow or away; more are dropped. */
export const USAGE_BUFFER_LIMIT = 10_000;
/** Rows the prune deletes per statement. */
const PRUNE_BATCH = 10_000;

// ---------------------------------------------------------------------------
// The recorder
// ---------------------------------------------------------------------------

/** One event to record. `props` has the fixed keys of its kind. */
export type UsageEventRecord = {
  [K in UsageKind]: {
    kind: K;
    workspaceId: string;
    /** view: a route pattern. ui: an event name. api: a procedure. cli: a command path. */
    name: string;
    props: UsageProps<K>;
    /** When it happened. Default: now. */
    at?: Date;
    actorId: string;
    onBehalfOfId: string | null;
    client: UsageClient;
    clientVersion?: string | null;
    route?: string | null;
    projectKey?: string | null;
    taskKey?: string | null;
    status?: number | null;
    code?: string | null;
    durationMs?: number | null;
    machine?: string | null;
    branch?: string | null;
  };
}[UsageKind];

export interface UsageRecorder {
  /** Whether this server records usage (USAGE_ANALYTICS=on). */
  readonly enabled: boolean;
  /** Buffers one event. Never throws and never waits; drops the event when not enabled. */
  record(event: UsageEventRecord): void;
  /** Writes what is buffered now. Resolves when it is written or has failed; never rejects. */
  flush(): Promise<void>;
  /** Writes what is buffered and records nothing more. For shutdown. */
  stop(): Promise<void>;
}

export interface UsageRecorderOptions {
  enabled: boolean;
  /** Gets every failed write. Default: console.error. */
  onError?: (error: unknown) => void;
  /** Clock override for tests. */
  now?: () => Date;
}

type UsageRow = typeof usageEvent.$inferInsert;

const nameSchemas: Record<UsageKind, z.ZodType<string>> = {
  view: UsageRoute,
  ui: UsageUiEventName,
  api: UsageProcedure,
  cli: UsageCommand,
};

/** `value` when it fits `schema`, else null. */
function fitting<T>(schema: z.ZodType<T>, value: unknown): T | null {
  return schema.safeParse(value).data ?? null;
}

function toRow(event: UsageEventRecord, now: () => Date): UsageRow {
  const { durationMs, status } = event;
  if (event.kind === 'ui' && !isUsageUiValue(UsageUiEventName.parse(event.name), event.props.value)) {
    throw new Error(`${event.name} got a value outside its list`);
  }
  return {
    workspaceId: event.workspaceId,
    kind: event.kind,
    name: nameSchemas[event.kind].parse(event.name),
    occurredAt: event.at ?? now(),
    actorId: event.actorId,
    onBehalfOfId: event.onBehalfOfId,
    client: event.client,
    clientVersion: fitting(UsageVersion, event.clientVersion),
    route: fitting(UsageRoute, event.route),
    projectKey: fitting(ProjectKeyInput, event.projectKey),
    taskKey: fitting(TaskKeyInput, event.taskKey),
    status: Number.isInteger(status) ? status : null,
    code: fitting(UsageCode, event.code),
    durationMs:
      durationMs != null && Number.isFinite(durationMs)
        ? Math.min(Math.max(Math.round(durationMs), 0), MAX_INTEGER)
        : null,
    machine: parseSourceHeader(event.machine),
    branch: parseSourceHeader(event.branch),
    // Parsing drops keys the contract doesn't name.
    props: usagePropsSchemas[event.kind].parse(event.props),
  };
}

const DISABLED: UsageRecorder = {
  enabled: false,
  record() {},
  async flush() {},
  async stop() {},
};

/**
 * Builds the process's recorder. It writes the buffer in one insert every USAGE_FLUSH_MS or every
 * USAGE_FLUSH_SIZE events, one insert at a time, so it holds at most one database connection.
 */
export function createUsageRecorder(db: Db, options: UsageRecorderOptions): UsageRecorder {
  if (!options.enabled) return DISABLED;
  const now = options.now ?? (() => new Date());
  const buffer: UsageRow[] = [];
  let timer: NodeJS.Timeout | undefined;
  let writing = false;
  let stopped = false;
  let overflowing = false;
  /** The last write asked for; writes run one after another. */
  let tail: Promise<void> = Promise.resolve();

  function report(error: unknown): void {
    try {
      if (options.onError) options.onError(error);
      else console.error('usage: recording failed:', error);
    } catch {
      // A broken logger must not break the request being recorded.
    }
  }

  async function insert(rows: UsageRow[]): Promise<void> {
    try {
      await db.insert(usageEvent).values(rows);
    } catch (error) {
      if (!isForeignKeyViolation(error)) return report(error);
      // One event names a workspace or account deleted since (deleting a workspace is itself an
      // event). It must not take the others with it.
      for (const row of rows) {
        try {
          await db.insert(usageEvent).values(row);
        } catch (rowError) {
          if (!isForeignKeyViolation(rowError)) report(rowError);
        }
      }
    }
  }

  /** Writes the events held when it starts; later ones wait for the timer or a full batch. */
  async function drain(): Promise<void> {
    writing = true;
    let left = buffer.length;
    while (left > 0) {
      const rows = buffer.splice(0, Math.min(left, USAGE_FLUSH_SIZE));
      left -= rows.length;
      await insert(rows);
    }
    overflowing = false;
    writing = false;
    schedule();
  }

  function flush(): Promise<void> {
    clearTimeout(timer);
    timer = undefined;
    tail = tail.then(drain);
    return tail;
  }

  function schedule(): void {
    if (writing || buffer.length === 0) return;
    if (buffer.length >= USAGE_FLUSH_SIZE) void flush();
    else if (!timer) {
      timer = setTimeout(() => void flush(), USAGE_FLUSH_MS);
      // The process may exit without waiting; stop() writes the rest on a clean shutdown.
      timer.unref();
    }
  }

  return {
    enabled: true,
    record(event) {
      if (stopped) return;
      if (buffer.length >= USAGE_BUFFER_LIMIT) {
        if (!overflowing) report(new Error('Usage events are dropped: the database is too slow'));
        overflowing = true;
        return;
      }
      try {
        buffer.push(toRow(event, now));
      } catch (error) {
        return report(error);
      }
      schedule();
    },
    flush,
    async stop() {
      stopped = true;
      await flush();
    },
  };
}

// ---------------------------------------------------------------------------
// What clients send
// ---------------------------------------------------------------------------

/**
 * A client's own time when it lies within the last USAGE_CLIENT_TIME_DAYS days, else `now`: clocks
 * are wrong, and a late event must not land in a month that was archived long ago.
 */
export function clampClientTime(at: string, now: Date): Date {
  const time = new Date(at);
  const age = now.getTime() - time.getTime();
  return age >= 0 && age <= USAGE_CLIENT_TIME_DAYS * DAY_MS ? time : now;
}

export interface BrowserEventOptions {
  /** The app's route patterns. A view of anything else is dropped, and such a `route` is cleared. */
  routes: ReadonlySet<string>;
  /** From USAGE_CLIENT_HEADER. Default: browser. */
  client?: 'browser' | 'desktop';
  clientVersion?: string | null;
}

/**
 * POST /usage/events: records what a signed-in person's browser sent. Forbidden for API keys;
 * Invalid for a name or value outside USAGE_UI_EVENTS. Stores nothing when the switch is off.
 */
export async function recordBrowserEvents(
  ctx: UsageContext,
  actor: Actor,
  input: z.input<typeof RecordUsageEventsInput>,
  options: BrowserEventOptions,
): Promise<void> {
  authorize(actor, 'usage.track');
  const { events } = parseInput(RecordUsageEventsInput, input);
  if (!ctx.usage?.enabled) return;
  const now = clockNow(ctx);
  for (const event of events) {
    const shared = {
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      onBehalfOfId: actor.onBehalfOfId,
      client: options.client ?? 'browser',
      clientVersion: options.clientVersion,
      name: event.name,
      at: clampClientTime(event.at, now),
      projectKey: event.project,
      taskKey: event.task,
    };
    if (event.kind === 'view') {
      if (!options.routes.has(event.name)) continue;
      ctx.usage.record({
        ...shared,
        kind: 'view',
        durationMs: event.durationMs,
        props: { visibleMs: event.visibleMs },
      });
    } else {
      ctx.usage.record({
        ...shared,
        kind: 'ui',
        route: event.route && options.routes.has(event.route) ? event.route : null,
        props: { value: event.value ?? null },
      });
    }
  }
}

/**
 * POST /usage/cli: records command reports as events of the key's owner. Forbidden without an API
 * key. Stores nothing when the switch is off.
 */
export async function recordCliReports(
  ctx: UsageContext,
  actor: Actor,
  input: z.input<typeof RecordCliReportsInput>,
): Promise<void> {
  authorize(actor, 'usage.report');
  const { reports } = parseInput(RecordCliReportsInput, input);
  if (!ctx.usage?.enabled) return;
  const now = clockNow(ctx);
  for (const report of reports) {
    const { flags, unknown, attempts, queued, timedOut } = report;
    ctx.usage.record({
      kind: 'cli',
      workspaceId: actor.workspaceId,
      actorId: actor.userId,
      onBehalfOfId: actor.onBehalfOfId,
      client: 'cli',
      clientVersion: report.version,
      name: report.command,
      at: clampClientTime(report.at, now),
      taskKey: report.task,
      status: report.exitCode,
      code: report.code,
      durationMs: report.durationMs,
      machine: report.machine,
      branch: report.branch,
      props: { flags, unknown, attempts, queued, timedOut },
    });
  }
}

// ---------------------------------------------------------------------------
// Reading
// ---------------------------------------------------------------------------

/** Throws UsageOff (409) unless the server records usage. */
export function assertUsageOn(ctx: UsageContext): void {
  if (!ctx.usage?.enabled) throw new UsageOff();
}

/** A page boundary: the last row's occurred_at with microseconds, and its id. */
const EventCursor = z.tuple([z.iso.datetime({ offset: true }), z.uuid()]);

function decodeCursor(value: string): z.output<typeof EventCursor> {
  try {
    return EventCursor.parse(JSON.parse(Buffer.from(value, 'base64url').toString('utf8')));
  } catch {
    throw new Invalid('The cursor is not valid', { issues: [{ path: 'cursor', message: 'Invalid cursor' }] });
  }
}

const OCCURRED_AT_TEXT = sql<string>`to_char(${usageEvent.occurredAt} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * GET /usage/events: the workspace's events, oldest first, for the readers assertUsageReader lets
 * in. UsageOff when the switch is off, even when older events are still stored.
 */
export async function listUsageEvents(
  ctx: UsageContext,
  actor: Actor,
  input: z.input<typeof ListUsageEventsInput> = {},
): Promise<UsageEventPage> {
  await assertUsageReader(ctx, actor);
  assertUsageOn(ctx);
  const { kind, since, until, cursor, limit } = parseInput(ListUsageEventsInput, input);
  const after = cursor ? decodeCursor(cursor) : null;
  const rows = await ctx.db
    .select({ event: usageEvent, occurredAtText: OCCURRED_AT_TEXT })
    .from(usageEvent)
    .where(
      and(
        eq(usageEvent.workspaceId, actor.workspaceId),
        kind ? inArray(usageEvent.kind, kind) : undefined,
        since ? gte(usageEvent.occurredAt, new Date(since)) : undefined,
        until ? lt(usageEvent.occurredAt, new Date(until)) : undefined,
        after
          ? sql`(${usageEvent.occurredAt}, ${usageEvent.id}) > (${after[0]}::timestamptz, ${after[1]}::uuid)`
          : undefined,
      ),
    )
    .orderBy(asc(usageEvent.occurredAt), asc(usageEvent.id))
    .limit(limit + 1);
  const page = rows.slice(0, limit);
  const last = rows.length > limit ? page.at(-1) : undefined;
  return UsageEventPage.parse({
    items: page.map(({ event }) => ({
      id: event.id,
      kind: event.kind,
      name: event.name,
      at: event.occurredAt,
      actorId: event.actorId,
      onBehalfOfId: event.onBehalfOfId,
      client: event.client,
      clientVersion: event.clientVersion,
      route: event.route,
      project: event.projectKey,
      task: event.taskKey,
      status: event.status,
      code: event.code,
      durationMs: event.durationMs,
      machine: event.machine,
      branch: event.branch,
      props: event.props,
    })),
    nextCursor: last
      ? Buffer.from(JSON.stringify([last.occurredAtText, last.event.id])).toString('base64url')
      : null,
  });
}

// ---------------------------------------------------------------------------
// Pruning
// ---------------------------------------------------------------------------

/**
 * The nightly job (usage.prune, 03:30 in APP_TIME_ZONE): deletes the events of every workspace
 * older than USAGE_RETENTION_DAYS, in batches.
 */
export async function pruneUsageEvents(
  ctx: DbContext,
  options: { now?: Date } = {},
): Promise<{ deleted: number }> {
  const now = options.now ?? clockNow(ctx);
  const cutoff = new Date(now.getTime() - USAGE_RETENTION_DAYS * DAY_MS).toISOString();
  let deleted = 0;
  for (;;) {
    const [row] = await ctx.db.execute<{ n: number }>(
      sql`with gone as (
          delete from usage_event where id in (
            select id from usage_event where occurred_at < ${cutoff}::timestamptz limit ${PRUNE_BATCH})
          returning 1)
        select count(*)::int as n from gone`,
      'objects',
    );
    const n = row?.n ?? 0;
    deleted += n;
    if (n < PRUNE_BATCH) return { deleted };
  }
}
