// The task life cycle report (M11, PM-78): how long tasks stay in each status and who moved them,
// computed from activity when it is read, so it works whether or not the server records usage.
//
// intervalsSql() holds the rules, once, for this report and for the per-project part of the usage
// summary:
// - A task's life starts at its task.created row. Backlog.md's first read writes none, so an imported
//   task starts at the project's import row and is marked imported; a task with neither (a raw
//   insert) starts at its created_at, by the system.
// - The first status is the one task.created names, else what the first move says it left. Without
//   either it is Todo, the default task.created leaves out, or, for a task Backlog.md brought in
//   (whose rows never name it), the status the task has now.
// - Every later row that changes the status ends one interval and starts the next. When a row says
//   it left another status than the one before set, the time stays with the status on record.
// - When the last row doesn't lead to the status the task has now, a last interval by the system
//   says so. It starts when the task closed, or for open tasks at their last update: the change
//   happened no later than that.
// - Hidden tasks (their Backlog.md file is gone) are left out, as everywhere in core; archived ones
//   are in.
import {
  DEFAULT_LIFECYCLE_DAYS,
  formatTaskKey,
  GetTaskLifecycleInput,
  isOpenStatus,
  type LifecycleMover,
  type LifecycleUsage,
  type TaskLifecycle,
  TaskLifecyclePage,
  type TaskStatus,
} from '@zamu/contracts';
import { schema, type Tx } from '@zamu/db';
import { and, asc, eq, gt, inArray, isNull, or, type SQL, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type Actor, assertUsageReader } from './authz';
import type { DbContext, UsageContext } from './context';
import { clockNow } from './cycles';
import { Invalid, NotFound, parseInput } from './errors';
import { findProjectByKey, toDate } from './internal';

const { activity, milestone, project, task, user } = schema;

const DAY_MS = 86_400_000;
/** Below this many finished intervals of a status, a project has no usual length to be stuck against. */
const STUCK_MIN_INTERVALS = 10;
/** An activity row that changes the status. */
const STATUS_CHANGE = JSON.stringify([{ field: 'status' }]);

/**
 * Runs the queries of a report in one read-only transaction: they see one snapshot, so the parts
 * agree with each other, and they take one connection. The limits below read the whole history of a
 * project, hundreds of thousands of rows sorted by task. Postgres would compile that query (jit),
 * which takes as long as running it, and sort on disk.
 */
export function readReport<T>({ db }: DbContext, read: (tx: Tx) => Promise<T>): Promise<T> {
  return db.transaction(
    async (tx) => {
      await tx.execute(sql`select set_config('jit', 'off', true), set_config('work_mem', '64MB', true)`);
      return read(tx);
    },
    { isolationLevel: 'repeatable read', accessMode: 'read only' },
  );
}

/** A list of ids as one array parameter. */
export function uuidArray(ids: string[]): SQL {
  return sql`${sql.param(ids)}::uuid[]`;
}

// ---------------------------------------------------------------------------
// Intervals
// ---------------------------------------------------------------------------

/** The projects a query reads: their ids, already looked up in the workspace. */
export interface IntervalScope {
  workspaceId: string;
  projectIds: string[];
}

/**
 * A select of the status intervals of the tasks of `scope` that match `where`, a condition on the
 * task row `t`. Columns: task_id, project_id, pos (rising within a task), status, from_at, to_at
 * (null for the current one), moved_by (LIFECYCLE_MOVERS) and imported. Hidden tasks have none.
 */
export function intervalsSql({ workspaceId, projectIds }: IntervalScope, where: SQL): SQL {
  const workspace = sql`${workspaceId}::uuid`;
  // Each row carries what later steps need of its task (now_status, changed_at): joining scoped
  // again would cost more than the report itself.
  return sql`
    with scoped as (
      select t.id, t.project_id, t.status::text as now_status, t.created_at,
        t.backlog_id is not null as from_backlog,
        case when t.status in ('done', 'canceled') then coalesce(t.closed_at, t.updated_at) else t.updated_at end as changed_at
      from task t
      where t.project_id = any(${uuidArray(projectIds)}) and t.hidden_at is null and ${where}
    ),
    moves as (
      select a.task_id, s.project_id, s.now_status, s.changed_at, a.id, a.created_at as at,
        a.type = 'task.created' as is_start, c.item ->> 'from' as left_status, c.item ->> 'to' as status,
        case when a.origin <> 'app' then a.origin when a.actor_id is null then 'system' else u.kind end as moved_by,
        false as imported
      from scoped s
      join activity a on a.task_id = s.id and a.workspace_id = ${workspace}
      left join "user" u on u.id = a.actor_id
      cross join lateral (
        select jsonb_path_query_first(a.changes, '$[*] ? (@.field == "status")') as item) c
      where a.type = 'task.created' or c.item is not null
      union all
      -- Tasks without a task.created row.
      select s.id, s.project_id, s.now_status, s.changed_at, null,
        case when s.from_backlog then coalesce(i.at, s.created_at) else s.created_at end,
        true, null, null, case when s.from_backlog then 'backlog' else 'system' end, s.from_backlog
      from scoped s
      left join (
        select a.project_id, max(a.created_at) as at from activity a
        where a.workspace_id = ${workspace} and a.task_id is null and a.type = 'project.backlog_imported'
        group by a.project_id) i on i.project_id = s.project_id
      where not exists (select 1 from activity a where a.task_id = s.id and a.type = 'task.created')
    ),
    steps as (
      select m.task_id, m.project_id, m.now_status, m.changed_at, m.moved_by,
        row_number() over w as n,
        first_value(m.imported) over w as imported,
        -- A start is never later than the first move.
        case when m.is_start then least(m.at, lead(m.at) over w) else m.at end as at,
        lead(m.at) over w as next_at,
        coalesce(m.status, lead(m.left_status) over w,
          case when m.moved_by = 'backlog' then m.now_status else 'todo' end) as status
      from moves m
      window w as (partition by m.task_id order by m.is_start desc, m.at, m.id)
    ),
    -- The last step twice when it doesn't lead to the status the task has now.
    ended as (
      select s.*, s.next_at is null and s.status <> s.now_status as unexplained,
        generate_series(0, case when s.next_at is null and s.status <> s.now_status then 1 else 0 end) as tail
      from steps s
    )
    select e.task_id, e.project_id, e.n * 2 + e.tail as pos, e.imported,
      case when e.tail = 0 then e.status else e.now_status end as status,
      case when e.tail = 0 then e.at else greatest(e.at, e.changed_at) end as from_at,
      case when e.tail = 1 then null when e.unexplained then greatest(e.at, e.changed_at) else e.next_at end as to_at,
      case when e.tail = 0 then e.moved_by else 'system' end as moved_by
    from ended e`;
}

/**
 * intervalsSql with what each interval says about reviews. sent_back: the task came here from In
 * review or Done and the status is an open one before that. review_from: on a Done interval, when
 * the task first came to In review since it last closed, whoever moved it (or created it there); the
 * wait ends as Done begins.
 */
export function reviewedIntervalsSql(scope: IntervalScope, where: SQL): SQL {
  return sql`
    select l.*,
      coalesce(l.came_from in ('in_review', 'done') and l.status in ('backlog', 'todo', 'in_progress')
        or l.came_from = 'done' and l.status = 'in_review', false) as sent_back,
      case when l.status = 'done' then
        min(l.from_at) filter (where l.status = 'in_review') over (partition by l.task_id, l.round)
      end as review_from
    from (
      select i.*, lag(i.status) over w as came_from,
        -- Closing ends a round, and belongs to the round it ends.
        count(*) filter (where i.status in ('done', 'canceled'))
          over (w rows between unbounded preceding and 1 preceding) as round
      from (${intervalsSql(scope, where)}) i
      window w as (partition by i.task_id order by i.pos)
    ) l`;
}

/** A task that may be stuck: open and not archived. A condition on the task row `t`. */
export const CAN_BE_STUCK = sql`t.status not in ('done', 'canceled') and t.archived_at is null`;

/** How long a status usually lasts in a project. */
export interface StatusLimit {
  projectId: string;
  status: TaskStatus;
  /** The 90th percentile of its finished intervals, over all history. */
  ms: number;
}

/**
 * Per project and open status, the length past which a task counts as stuck. A status with fewer
 * than STUCK_MIN_INTERVALS finished intervals has none, so nothing is stuck in it.
 */
export async function statusLimits(tx: Tx, scope: IntervalScope): Promise<StatusLimit[]> {
  if (scope.projectIds.length === 0) return [];
  const rows = await tx.execute<{ projectId: string; status: TaskStatus; ms: string | number }>(
    sql`select i.project_id as "projectId", i.status,
        percentile_cont(0.9) within group (order by extract(epoch from i.to_at - i.from_at)::float8 * 1000) as ms
      from (${intervalsSql(scope, sql`true`)}) i
      where i.to_at is not null and i.status not in ('done', 'canceled')
      group by i.project_id, i.status
      having count(*) >= ${STUCK_MIN_INTERVALS}`,
    'objects',
  );
  return rows.map((row) => ({ ...row, ms: Number(row.ms) }));
}

// ---------------------------------------------------------------------------
// The report
// ---------------------------------------------------------------------------

interface Interval {
  taskId: string;
  status: TaskStatus;
  from: Date;
  to: Date | null;
  by: LifecycleMover;
  imported: boolean;
  sentBack: boolean;
  reviewFrom: Date | null;
}

async function loadIntervals(
  tx: Tx,
  scope: IntervalScope,
  taskIds: string[],
): Promise<Map<string, Interval[]>> {
  const byTask = new Map<string, Interval[]>();
  if (taskIds.length === 0) return byTask;
  type Row = Omit<Interval, 'from' | 'to' | 'reviewFrom'> & {
    from: Date | string;
    to: Date | string | null;
    reviewFrom: Date | string | null;
  };
  const rows = await tx.execute<Row & Record<string, unknown>>(
    sql`select r.task_id as "taskId", r.status, r.from_at as "from", r.to_at as "to", r.moved_by as "by",
        r.imported, r.sent_back as "sentBack", r.review_from as "reviewFrom"
      from (${reviewedIntervalsSql(scope, sql`t.id = any(${uuidArray(taskIds)})`)}) r
      order by r.task_id, r.pos`,
    'objects',
  );
  for (const row of rows) {
    const list = byTask.get(row.taskId) ?? [];
    byTask.set(row.taskId, list);
    list.push({
      ...row,
      from: toDate(row.from),
      to: row.to === null ? null : toDate(row.to),
      reviewFrom: row.reviewFrom === null ? null : toDate(row.reviewFrom),
    });
  }
  return byTask;
}

/**
 * What the API recorded about each task during each of its In progress intervals. Only api events
 * count: the CLI reports the same calls, and the same refusals, a second time.
 */
async function loadIntervalUsage(
  tx: Tx,
  workspaceId: string,
  spans: { key: string; interval: Interval }[],
): Promise<Map<Interval, LifecycleUsage>> {
  const found = new Map<Interval, LifecycleUsage>();
  if (spans.length === 0) return found;
  const rows = await tx.execute<{
    n: string | number;
    code: string | null;
    machine: string | null;
    branch: string | null;
    calls: string | number;
  }>(
    sql`select s.n, e.code, e.machine, e.branch, count(*) as calls
      from unnest(
        ${sql.param(spans.map((span) => span.key))}::text[],
        ${sql.param(spans.map((span) => span.interval.from.toISOString()))}::timestamptz[],
        ${sql.param(spans.map((span) => span.interval.to?.toISOString() ?? 'infinity'))}::timestamptz[]
      ) with ordinality as s(key, from_at, to_at, n)
      join usage_event e on e.workspace_id = ${workspaceId}::uuid and e.task_key = s.key
        and e.occurred_at >= s.from_at and e.occurred_at < s.to_at and e.kind = 'api'
      group by s.n, e.code, e.machine, e.branch
      order by e.code, e.machine, e.branch`,
    'objects',
  );
  for (const { interval } of spans) {
    found.set(interval, { apiCalls: 0, refusals: {}, machines: [], branches: [] });
  }
  for (const row of rows) {
    const interval = spans[Number(row.n) - 1]?.interval;
    const usage = interval && found.get(interval);
    if (!usage) continue;
    const calls = Number(row.calls);
    usage.apiCalls += calls;
    if (row.code !== null) usage.refusals[row.code] = (usage.refusals[row.code] ?? 0) + calls;
    if (row.machine !== null && !usage.machines.includes(row.machine)) usage.machines.push(row.machine);
    if (row.branch !== null && !usage.branches.includes(row.branch)) usage.branches.push(row.branch);
  }
  for (const usage of found.values()) {
    usage.machines.sort();
    usage.branches.sort();
  }
  return found;
}

function decodeCursor(value: string): string {
  const id = z.uuid().safeParse(Buffer.from(value, 'base64url').toString('utf8'));
  if (id.success) return id.data;
  throw new Invalid('The cursor is not valid', { issues: [{ path: 'cursor', message: 'Invalid cursor' }] });
}

/** The milestones named `value` (ignoring case) or with that id. Several projects may share a name. */
async function milestoneIds(
  ctx: DbContext,
  actor: Actor,
  value: string,
  projectId: string | undefined,
): Promise<string[]> {
  const id = z.uuid().safeParse(value);
  const rows = await ctx.db
    .select({ id: milestone.id })
    .from(milestone)
    .where(
      and(
        eq(milestone.workspaceId, actor.workspaceId),
        projectId ? eq(milestone.projectId, projectId) : undefined,
        or(
          sql`lower(${milestone.name}) = lower(${value})`,
          id.success ? eq(milestone.id, id.data) : undefined,
        ),
      ),
    );
  if (rows.length === 0) throw new NotFound(`Milestone ${value} not found`);
  return rows.map((row) => row.id);
}

/**
 * Whether the life of a task overlaps the window. A task's intervals leave no gap, so that is: it
 * started before `until`, and it is open or closed at or after `since`. The Done or Canceled a task
 * rests in counts as the moment it began; as an interval without an end it would keep every task
 * that ever closed in every window.
 */
function overlaps(since: Date, until: Date | null): (SQL | undefined)[] {
  const from = sql`${since.toISOString()}::timestamptz`;
  return [
    or(
      sql`${task.status} not in ('done', 'canceled')`,
      sql`${task.closedAt} >= ${from}`,
      sql`exists (select 1 from ${activity} where ${activity.taskId} = ${task.id}
        and ${activity.createdAt} >= ${from}
        and (${activity.type} = 'task.created' or ${activity.changes} @> ${STATUS_CHANGE}::jsonb))`,
    ),
    // Without `until` the window ends now, and every task has started.
    until
      ? sql`coalesce(
          (select min(${activity.createdAt}) from ${activity} where ${activity.taskId} = ${task.id}
            and ${activity.type} = 'task.created'),
          (select max(i.created_at) from activity i where ${task.backlogId} is not null
            and i.project_id = ${task.projectId} and i.task_id is null and i.type = 'project.backlog_imported'),
          ${task.createdAt}) < ${until.toISOString()}::timestamptz`
      : undefined,
  ];
}

/**
 * GET /usage/lifecycle, for the readers assertUsageReader lets in: the whole life of each task whose
 * life overlaps the window, in the order the tasks entered Zamu.
 */
export async function taskLifecycle(
  ctx: UsageContext,
  actor: Actor,
  input: z.input<typeof GetTaskLifecycleInput> = {},
): Promise<TaskLifecyclePage> {
  await assertUsageReader(ctx, actor);
  const filters = parseInput(GetTaskLifecycleInput, input);
  const now = clockNow(ctx);
  const until = filters.until ? new Date(filters.until) : now;
  const since = filters.since
    ? new Date(filters.since)
    : new Date(until.getTime() - DEFAULT_LIFECYCLE_DAYS * DAY_MS);
  const after = filters.cursor ? decodeCursor(filters.cursor) : null;
  const projectRow = filters.project ? await findProjectByKey(ctx.db, actor, filters.project) : null;
  const inMilestones = filters.milestone
    ? await milestoneIds(ctx, actor, filters.milestone, projectRow?.id)
    : null;

  return readReport(ctx, async (tx) => {
    const rows = await tx
      .select({
        id: task.id,
        number: task.number,
        keySuffix: task.keySuffix,
        archivedAt: task.archivedAt,
        projectId: project.id,
        projectKey: project.key,
        milestone: milestone.name,
        assigneeKind: user.kind,
      })
      .from(task)
      .innerJoin(project, eq(project.id, task.projectId))
      .leftJoin(milestone, eq(milestone.id, task.milestoneId))
      .leftJoin(user, eq(user.id, task.assigneeId))
      .where(
        and(
          eq(project.workspaceId, actor.workspaceId),
          projectRow ? eq(task.projectId, projectRow.id) : undefined,
          inMilestones ? inArray(task.milestoneId, inMilestones) : undefined,
          isNull(task.hiddenAt),
          after ? gt(task.id, after) : undefined,
          ...overlaps(since, filters.until ? until : null),
        ),
      )
      .orderBy(asc(task.id))
      .limit(filters.limit + 1);
    const page = rows.slice(0, filters.limit).map((row) => ({
      ...row,
      key: formatTaskKey(row.projectKey, row.number, row.keySuffix),
    }));

    const { workspaceId } = actor;
    const intervals = await loadIntervals(
      tx,
      { workspaceId, projectIds: [...new Set(page.map((row) => row.projectId))] },
      page.map((row) => row.id),
    );
    const waiting = page.filter((row) => {
      const current = intervals.get(row.id)?.at(-1);
      return current && isOpenStatus(current.status) && row.archivedAt === null;
    });
    const limits = await statusLimits(tx, {
      workspaceId,
      projectIds: [...new Set(waiting.map((row) => row.projectId))],
    });
    const spans = page.flatMap(({ id, key }) =>
      (intervals.get(id) ?? [])
        .filter((interval) => interval.status === 'in_progress')
        .map((interval) => ({ key, interval })),
    );
    const usage = await loadIntervalUsage(tx, workspaceId, ctx.usage?.enabled ? spans : []);
    const limitOf = new Map(limits.map((limit) => [`${limit.projectId} ${limit.status}`, limit.ms]));

    const items = page.flatMap((row): z.input<typeof TaskLifecycle>[] => {
      const life = intervals.get(row.id) ?? [];
      const current = life.at(-1);
      // Every task has at least the interval it is in; this is for the compiler.
      if (!current) return [];
      const msByStatus: Partial<Record<TaskStatus, number>> = {};
      let reviewWaitMs: number | null = null;
      for (const { status, from, to, reviewFrom } of life) {
        if (to) msByStatus[status] = (msByStatus[status] ?? 0) + (to.getTime() - from.getTime());
        if (reviewFrom) reviewWaitMs = (reviewWaitMs ?? 0) + (from.getTime() - reviewFrom.getTime());
      }
      const limit = limitOf.get(`${row.projectId} ${current.status}`);
      return [
        {
          key: row.key,
          project: row.projectKey,
          milestone: row.milestone,
          status: current.status,
          outcome: isOpenStatus(current.status) ? 'open' : (current.status as 'done' | 'canceled'),
          assigneeKind: row.assigneeKind,
          imported: current.imported,
          intervals: life.map((interval) => ({
            status: interval.status,
            from: interval.from,
            to: interval.to,
            by: interval.by,
            ...(usage.has(interval) ? { usage: usage.get(interval) } : {}),
          })),
          msByStatus,
          reviewWaitMs,
          sentBack: life.filter((interval) => interval.sentBack).length,
          stuck:
            row.archivedAt === null && limit !== undefined && now.getTime() - current.from.getTime() > limit,
        },
      ];
    });
    const last = rows.length > filters.limit ? page.at(-1) : undefined;
    return TaskLifecyclePage.parse({
      since,
      until,
      items,
      nextCursor: last ? Buffer.from(last.id).toString('base64url') : null,
    });
  });
}
