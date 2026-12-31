// Status drift (M10): tasks whose status no longer says what is going on. One rule, read by the
// `drift` filter and field of the task list (tasks.ts) and by Home's drift group (home.ts), so the
// CLI, the API and the web never disagree. It exists twice on purpose: driftOf for rows already
// loaded, and the same rule in SQL for picking tasks out of a whole workspace; drift.test.ts holds
// the two against each other.
//
// The kinds, at most one per task, in this order (contract: DRIFT_KINDS):
// - settled: at least one criterion or done item, none open, and the task is in Backlog, Todo or In
//   progress. Waived items are settled.
// - started: Backlog or Todo with at least one checked item. A waived one is no sign of work.
// - quiet: In progress, last touched more than DRIFT_QUIET_DAYS days ago, and no check-again day
//   after today says that this is expected.
// Archived and hidden tasks never drift. "Last touched" is the dashboard's: the later of the task's
// last update and its newest comment.
import {
  DRIFT_ANY,
  DRIFT_KINDS,
  DRIFT_QUIET_DAYS,
  type DriftFilter,
  type DriftKind,
  type TaskDrift,
  type TaskStatus,
  type WorkItemProgress,
} from '@zamu/contracts';
import { type SQL, sql } from 'drizzle-orm';
import type { z } from 'zod';
import { type ClockContext, clockNow, todayIn } from './cycles';

const DAY_MS = 86_400_000;

/** Statuses a checklist can contradict: the task is not handed over yet. */
const NOT_STARTED_STATUSES = ['backlog', 'todo'] as const satisfies readonly TaskStatus[];
const DRIFT_STATUSES = [...NOT_STARTED_STATUSES, 'in_progress'] as const satisfies readonly TaskStatus[];

/** "Now" for the quiet limit, and the calendar day in APP_TIME_ZONE for check-again days. */
export interface DriftClock {
  now: Date;
  today: string;
}

export function driftClock(ctx: ClockContext): DriftClock {
  return { now: clockNow(ctx), today: todayIn(ctx) };
}

/** An In progress task last touched before this is quiet. */
function quietCutoff(clock: DriftClock): Date {
  return new Date(clock.now.getTime() - DRIFT_QUIET_DAYS * DAY_MS);
}

// ---------------------------------------------------------------------------
// For rows already loaded
// ---------------------------------------------------------------------------

/** What the rule reads of a task. */
export interface DriftFacts {
  status: TaskStatus;
  hiddenAt: Date | null;
  archivedAt: Date | null;
  checkAgainOn: string | null;
  updatedAt: Date;
  /** The newest comment, deleted ones included; null without one. Read for In progress tasks only. */
  lastCommentAt: Date | null;
  /** Counts of both lists. `settled` counts waived items too, so checked is settled - waived. */
  criteria: WorkItemProgress;
  done: WorkItemProgress;
}

/** Why the task's status is out of date, or null when it isn't. */
export function driftOf(task: DriftFacts, clock: DriftClock): z.input<typeof TaskDrift> | null {
  if (task.hiddenAt || task.archivedAt) return null;
  if (!(DRIFT_STATUSES as readonly TaskStatus[]).includes(task.status)) return null;
  const { criteria, done } = task;
  if (criteria.total + done.total > 0 && criteria.open + done.open === 0) {
    return { kind: 'settled', since: null };
  }
  if (task.status !== 'in_progress') {
    const checked = criteria.settled - criteria.waived + done.settled - done.waived;
    return checked > 0 ? { kind: 'started', since: null } : null;
  }
  if (task.checkAgainOn !== null && task.checkAgainOn > clock.today) return null;
  const { updatedAt, lastCommentAt } = task;
  const touched = lastCommentAt && lastCommentAt > updatedAt ? lastCommentAt : updatedAt;
  return touched < quietCutoff(clock) ? { kind: 'quiet', since: touched } : null;
}

// ---------------------------------------------------------------------------
// In SQL
// ---------------------------------------------------------------------------

const statusList = (statuses: readonly TaskStatus[]) =>
  sql.raw(statuses.map((status) => `'${status}'`).join(', '));

/**
 * The later of updated_at and the newest comment of the task under `alias` (comment(task_id,
 * created_at) index). The dashboard's Stalled group reads it too.
 */
export function lastTouchSql(alias: string): SQL {
  return sql.raw(
    `greatest(${alias}.updated_at, (select max(lc.created_at) from comment lc where lc.task_id = ${alias}.id))`,
  );
}

/**
 * The drift kind of the task under `alias` as text, null when its status is fine: a scalar subquery
 * with one probe of task_item(task_id, kind, position), and one of the comments only for an In
 * progress task that was not updated lately. Callers narrow the scan with driftStatusSql first.
 */
export function driftKindSql(alias: string, clock: DriftClock): SQL {
  const t = sql.raw(alias);
  const cutoff = sql`${quietCutoff(clock).toISOString()}::timestamptz`;
  return sql`(
    select case
      when di.settled then 'settled'
      when ${t}.status in (${statusList(NOT_STARTED_STATUSES)}) then case when di.checked then 'started' end
      when ${t}.updated_at < ${cutoff}
        and (${t}.check_again_on is null or ${t}.check_again_on <= ${clock.today}::date)
        and ${lastTouchSql(alias)} < ${cutoff} then 'quiet'
    end
    from (
      select bool_and(i.state <> 'open') as settled, bool_or(i.state = 'checked') as checked
      from task_item i where i.task_id = ${t}.id) di
    where ${t}.status in (${statusList(DRIFT_STATUSES)}) and ${t}.hidden_at is null
      and ${t}.archived_at is null)`;
}

/** The statuses a drifting task can be in, as a plain condition an index on status can serve. */
export function driftStatusSql(alias: string): SQL {
  return sql`${sql.raw(alias)}.status in (${statusList(DRIFT_STATUSES)})`;
}

/** The list filter: the task under `alias` drifts in any of `filters` (`any` takes every kind). */
export function driftFilterSql(alias: string, filters: DriftFilter[], clock: DriftClock): SQL {
  const kind = driftKindSql(alias, clock);
  const kinds: DriftKind[] = filters.includes(DRIFT_ANY)
    ? [...DRIFT_KINDS]
    : filters.filter((filter) => filter !== DRIFT_ANY);
  const names = sql.join(
    kinds.map((value) => sql`${value}`),
    sql`, `,
  );
  return sql`(${driftStatusSql(alias)} and ${kind} in (${names}))`;
}
