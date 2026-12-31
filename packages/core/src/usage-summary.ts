// The usage summary (M11, PM-79): one report over a window that a person can read without further
// analysis. The event sections read usage_event; the per-project part is computed from history by
// the rules in lifecycle.ts, over the intervals, reviews and moves that ended in the window. The
// stuck tasks are the ones stuck now, whatever the window.
//
// Lists whose length depends on the data and not on the app (unknown words, repeated reads, tasks
// sent back) stop at USAGE_SUMMARY_LIST_LIMIT, most first; the others are complete.
import {
  DEFAULT_USAGE_SUMMARY_DAYS,
  formatTaskKey,
  GetUsageSummaryInput,
  TASK_STATUSES,
  type TaskStatus,
  USAGE_UI_EVENT_NAMES,
  UsageSummary,
  type UserKind,
} from '@zamu/contracts';
import { schema, type Tx } from '@zamu/db';
import { asc, eq, type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { type Actor, assertUsageReader } from './authz';
import type { UsageContext } from './context';
import { clockNow } from './cycles';
import { parseInput } from './errors';
import { toDate } from './internal';
import {
  CAN_BE_STUCK,
  type IntervalScope,
  intervalsSql,
  readReport,
  reviewedIntervalsSql,
  statusLimits,
} from './lifecycle';
import { assertUsageOn } from './usage';

const DAY_MS = 86_400_000;
/** Rows in the lists that have no natural end. */
export const USAGE_SUMMARY_LIST_LIMIT = 100;
/** The tasks stuck longest, per project. */
const STUCK_TASKS = 10;
/** More reads of one task by one member within an hour than this are repeated reads. */
const READS_PER_HOUR = 3;

export interface UsageSummaryOptions {
  /** The app's route patterns, to name the screens nobody opened. */
  routes: ReadonlySet<string>;
}

type Summary = z.input<typeof UsageSummary>;
type Num = string | number;

interface Window {
  workspaceId: string;
  since: Date;
  until: Date;
}

const ms = (value: Num | null): number => Math.round(Number(value ?? 0));

/** A percentile of an expression, over the rows of the group. */
function percentile(fraction: number, value: SQL): SQL {
  return sql`percentile_cont(${sql.raw(String(fraction))}) within group (order by ${value})`;
}

/** The window's events of one kind, under the alias e. */
function eventsOf(kind: 'view' | 'ui' | 'api' | 'cli', { workspaceId, since, until }: Window): SQL {
  return sql`from usage_event e where e.workspace_id = ${workspaceId}::uuid and e.kind = ${kind}
    and e.occurred_at >= ${since.toISOString()}::timestamptz and e.occurred_at < ${until.toISOString()}::timestamptz`;
}

/** Runs a query whose rows have these columns. */
function select<T extends object>(tx: Tx, query: SQL): Promise<T[]> {
  return tx.execute<T & Record<string, unknown>>(query, 'objects');
}

// ---------------------------------------------------------------------------
// Events
// ---------------------------------------------------------------------------

async function screens(tx: Tx, window: Window, routes: ReadonlySet<string>): Promise<Summary['screens']> {
  const rows = await select<{
    route: string;
    views: Num;
    visibleMs: Num;
    timed: Num;
    medianMs: Num | null;
    p95Ms: Num | null;
  }>(
    tx,
    sql`select e.name as route, count(*) as views, count(e.duration_ms) as timed,
        coalesce(sum((e.props ->> 'visibleMs')::bigint), 0) as "visibleMs",
        ${percentile(0.5, sql`e.duration_ms`)} as "medianMs", ${percentile(0.95, sql`e.duration_ms`)} as "p95Ms"
      ${eventsOf('view', window)}
      group by e.name order by views desc, e.name`,
  );
  const byViews = rows.map(({ route, views, visibleMs }) => ({
    route,
    views: Number(views),
    visibleMs: Number(visibleMs),
  }));
  const opened = new Set(rows.map((row) => row.route));
  return {
    byViews,
    byVisibleTime: byViews.toSorted((a, b) => b.visibleMs - a.visibleMs),
    unused: [...routes].filter((route) => !opened.has(route)).sort(),
    slowest: rows
      .filter((row) => Number(row.timed) > 0)
      .map(({ route, views, medianMs, p95Ms }) => ({
        route,
        views: Number(views),
        medianMs: ms(medianMs),
        p95Ms: ms(p95Ms),
      }))
      .sort((a, b) => b.p95Ms - a.p95Ms),
  };
}

async function interfaceEvents(tx: Tx, window: Window): Promise<Summary['interface']> {
  const rows = await select<{ name: string; value: string | null; count: Num }>(
    tx,
    sql`select e.name, e.props ->> 'value' as value, count(*) as count
      ${eventsOf('ui', window)}
      group by 1, 2 order by count desc, 1, 2`,
  );
  const fired = new Set(rows.map((row) => row.name));
  return {
    events: rows.map((row) => ({ ...row, count: Number(row.count) })),
    unused: USAGE_UI_EVENT_NAMES.filter((name) => !fired.has(name)),
  };
}

async function procedures(tx: Tx, window: Window): Promise<Summary['procedures']> {
  const rows = await select<{ name: string; calls: Num; medianMs: Num | null; p95Ms: Num | null }>(
    tx,
    sql`select e.name, count(*) as calls, ${percentile(0.5, sql`e.duration_ms`)} as "medianMs",
          ${percentile(0.95, sql`e.duration_ms`)} as "p95Ms"
        ${eventsOf('api', window)}
        group by e.name order by calls desc, e.name`,
  );
  const refusals = await select<{ code: string; procedure: string; count: Num }>(
    tx,
    sql`select e.code, e.name as procedure, count(*) as count
        ${eventsOf('api', window)} and e.code is not null
        group by e.code, e.name order by count desc, e.code, e.name`,
  );
  const byCalls = rows.map((row) => ({
    name: row.name,
    calls: Number(row.calls),
    medianMs: ms(row.medianMs),
    p95Ms: ms(row.p95Ms),
  }));
  return {
    byCalls,
    slowest: byCalls.toSorted((a, b) => b.p95Ms - a.p95Ms),
    refusals: refusals.map((row) => ({ ...row, count: Number(row.count) })),
  };
}

async function cli(tx: Tx, window: Window): Promise<Summary['cli']> {
  const commands = await select<{ command: string; runs: Num; failed: Num; queued: Num; timedOut: Num }>(
    tx,
    sql`select e.name as command, count(*) as runs, count(*) filter (where e.status <> 0) as failed,
          count(*) filter (where (e.props ->> 'queued')::boolean) as queued,
          count(*) filter (where (e.props ->> 'timedOut')::boolean) as "timedOut"
        ${eventsOf('cli', window)}
        group by e.name order by runs desc, e.name`,
  );
  // The same word typed after different commands is one unknown command, but a flag belongs to
  // its command.
  const unknown = await select<{ code: string; command: string | null; name: string; count: Num }>(
    tx,
    sql`select * from (
          select u.*, row_number() over (partition by u.code order by u.count desc, u.name, u.command) as rn
          from (
            select e.code, case when e.code = 'UNKNOWN_FLAG' then e.name end as command,
              e.props ->> 'unknown' as name, count(*) as count
            ${eventsOf('cli', window)} and e.code in ('UNKNOWN_COMMAND', 'UNKNOWN_FLAG')
              and e.props ->> 'unknown' is not null
            group by 1, 2, 3) u) r
        where r.rn <= ${USAGE_SUMMARY_LIST_LIMIT} order by r.rn`,
  );
  const total = (values: Num[]) => values.reduce<number>((sum, value) => sum + Number(value), 0);
  return {
    commands: commands.map((row) => ({
      command: row.command,
      runs: Number(row.runs),
      failed: Number(row.failed),
    })),
    unknownCommands: unknown
      .filter((row) => row.command === null)
      .map((row) => ({ name: row.name, count: Number(row.count) })),
    unknownFlags: unknown.flatMap((row) =>
      row.command === null ? [] : [{ command: row.command, name: row.name, count: Number(row.count) }],
    ),
    queued: total(commands.map((row) => row.queued)),
    timedOut: total(commands.map((row) => row.timedOut)),
  };
}

/**
 * Tasks one member read (tasks.get) more than READS_PER_HOUR times within an hour, with the most
 * reads in any hour. The web app is left out: it reads an open task again every 30 seconds by
 * itself. So are events whose member is gone, because they can't be told apart.
 */
async function repeatedReads(tx: Tx, window: Window): Promise<Summary['repeatedReads']> {
  const rows = await select<{ task: string; id: string; name: string; kind: UserKind; reads: Num }>(
    tx,
    sql`select r.task_key as task, u.id, u.name, u.kind, max(r.reads) as reads
      from (
        select e.task_key, e.actor_id, count(*) over (
          partition by e.task_key, e.actor_id order by e.occurred_at
          range between interval '1 hour' preceding and current row) as reads
        ${eventsOf('api', window)} and e.name = 'tasks.get' and e.task_key is not null
          and e.client not in ('browser', 'desktop')) r
      join "user" u on u.id = r.actor_id
      where r.reads > ${READS_PER_HOUR}
      group by r.task_key, u.id
      order by reads desc, r.task_key, u.name, u.id
      limit ${USAGE_SUMMARY_LIST_LIMIT}`,
  );
  return rows.map(({ task, reads, ...actor }) => ({ task, actor, reads: Number(reads) }));
}

// ---------------------------------------------------------------------------
// Projects
// ---------------------------------------------------------------------------

type ProjectSummary = Summary['projects'][number];

/** What ended in the window, per project: finished intervals, review waits and moves back. */
async function windowRows(tx: Tx, scope: IntervalScope, { since, until }: Window) {
  const inWindow = (column: SQL) =>
    sql`${column} >= ${since.toISOString()}::timestamptz and ${column} < ${until.toISOString()}::timestamptz`;
  // Everything counted here happens at a move, so tasks without one in the window add nothing. A
  // last change missing from the history is dated by closed_at or updated_at (intervalsSql).
  const moved = sql`(${inWindow(sql`t.updated_at`)} or ${inWindow(sql`t.closed_at`)} or exists (select 1 from activity a
    where a.task_id = t.id and ${inWindow(sql`a.created_at`)}))`;
  return select<{
    projectId: string;
    kind: 'status' | 'review' | 'sentBack';
    status: TaskStatus | null;
    number: number | null;
    keySuffix: string | null;
    count: Num;
    medianMs: Num | null;
    p90Ms: Num | null;
  }>(
    tx,
    sql`with life as materialized (${reviewedIntervalsSql(scope, moved)}),
      lengths as (
        select l.project_id, 'status' as kind, l.status, l.to_at - l.from_at as length from life l
        where ${inWindow(sql`l.to_at`)}
        union all
        select l.project_id, 'review', null, l.from_at - l.review_from from life l
        where l.review_from is not null and ${inWindow(sql`l.from_at`)}
      ),
      timed as (
        select d.*, extract(epoch from d.length)::float8 * 1000 as ms from lengths d
      ),
      returned as (
        select l.project_id, t.number, t.key_suffix, count(*) as times,
          row_number() over (partition by l.project_id order by count(*) desc, t.number, t.key_suffix nulls first) as rn
        from life l join task t on t.id = l.task_id
        where l.sent_back and ${inWindow(sql`l.from_at`)}
        group by l.project_id, t.id
      )
      select d.project_id as "projectId", d.kind, d.status, null::int as number, null::text as "keySuffix",
        count(*) as count, ${percentile(0.5, sql`d.ms`)} as "medianMs", ${percentile(0.9, sql`d.ms`)} as "p90Ms",
        0 as rn
      from timed d group by d.project_id, d.kind, d.status
      union all
      select b.project_id, 'sentBack', null, b.number, b.key_suffix, b.times, null, null, b.rn
      from returned b where b.rn <= ${USAGE_SUMMARY_LIST_LIMIT}
      order by rn`,
  );
}

/** The tasks stuck now, longest first, at most STUCK_TASKS per project. */
async function stuckRows(tx: Tx, scope: IntervalScope, now: Date) {
  const limits = await statusLimits(tx, scope);
  if (limits.length === 0) return [];
  return select<{
    projectId: string;
    number: number;
    keySuffix: string | null;
    status: TaskStatus;
    since: Date | string;
  }>(
    tx,
    sql`select r.* from (
        select i.project_id as "projectId", t.number, t.key_suffix as "keySuffix", i.status, i.from_at as since,
          row_number() over (partition by i.project_id order by i.from_at, t.number, t.key_suffix nulls first) as rn
        from (${intervalsSql(scope, CAN_BE_STUCK)}) i
        join task t on t.id = i.task_id
        join unnest(
          ${sql.param(limits.map((limit) => limit.projectId))}::uuid[],
          ${sql.param(limits.map((limit) => limit.status))}::text[],
          ${sql.param(limits.map((limit) => limit.ms))}::float8[]
        ) as x(project_id, status, ms) on x.project_id = i.project_id and x.status = i.status
        where i.to_at is null
          and extract(epoch from ${now.toISOString()}::timestamptz - i.from_at)::float8 * 1000 > x.ms) r
      where r.rn <= ${STUCK_TASKS}
      order by r."projectId", r.rn`,
  );
}

async function projects(tx: Tx, window: Window, now: Date): Promise<ProjectSummary[]> {
  const { workspaceId } = window;
  const list = await tx
    .select({ id: schema.project.id, key: schema.project.key, name: schema.project.name })
    .from(schema.project)
    .where(eq(schema.project.workspaceId, workspaceId))
    .orderBy(asc(schema.project.key));
  const scope = { workspaceId, projectIds: list.map((row) => row.id) };
  const ended = await windowRows(tx, scope, window);
  const stuck = await stuckRows(tx, scope, now);
  return list.map(({ id, key, name }) => {
    const mine = ended.filter((row) => row.projectId === id);
    const review = mine.find((row) => row.kind === 'review');
    return {
      key,
      name,
      statuses: TASK_STATUSES.flatMap((status) => {
        const row = mine.find((entry) => entry.kind === 'status' && entry.status === status);
        if (!row) return [];
        return [{ status, intervals: Number(row.count), medianMs: ms(row.medianMs), p90Ms: ms(row.p90Ms) }];
      }),
      medianReviewWaitMs: review ? ms(review.medianMs) : null,
      sentBack: mine.flatMap((row) =>
        row.kind === 'sentBack' && row.number !== null
          ? [{ task: formatTaskKey(key, row.number, row.keySuffix), times: Number(row.count) }]
          : [],
      ),
      stuck: stuck
        .filter((row) => row.projectId === id)
        .map((row) => {
          const since = toDate(row.since);
          return {
            task: formatTaskKey(key, row.number, row.keySuffix),
            status: row.status,
            since,
            ms: now.getTime() - since.getTime(),
          };
        }),
    };
  });
}

/** GET /usage/summary, for the readers assertUsageReader lets in. UsageOff when the switch is off. */
export async function usageSummary(
  ctx: UsageContext,
  actor: Actor,
  input: z.input<typeof GetUsageSummaryInput>,
  options: UsageSummaryOptions,
): Promise<UsageSummary> {
  await assertUsageReader(ctx, actor);
  assertUsageOn(ctx);
  const filters = parseInput(GetUsageSummaryInput, input);
  const now = clockNow(ctx);
  const until = filters.until ? new Date(filters.until) : now;
  const since = filters.since
    ? new Date(filters.since)
    : new Date(until.getTime() - DEFAULT_USAGE_SUMMARY_DAYS * DAY_MS);
  const window = { workspaceId: actor.workspaceId, since, until };
  return readReport(ctx, async (tx) =>
    UsageSummary.parse({
      since,
      until,
      screens: await screens(tx, window, options.routes),
      interface: await interfaceEvents(tx, window),
      procedures: await procedures(tx, window),
      cli: await cli(tx, window),
      repeatedReads: await repeatedReads(tx, window),
      projects: await projects(tx, window, now),
    }),
  );
}
