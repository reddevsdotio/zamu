// The order of tasks across projects (M12), as SQL. Home (home.ts) and the task list (tasks.ts) sort
// with these keys, so the SQL is written down once. comparePriorityOrder in @zamu/contracts is the
// same rule as a function, for the preview of the project ranking: change both, and
// priority-order.test.ts compares them. First to last:
// 1. Urgent tasks, then High tasks, from any project.
// 2. Every other task by its project's level: High, Normal, Low.
// 3. Inside a level by the task's priority: Medium, Low, none.
// 4. Then by the project's position inside its level. A project without one comes after those that
//    have one, and two such projects tie.
// Among Urgent tasks, and among High tasks, the project's level and then its position break ties.
// The keys don't make the order total: callers add their own after them, ending with a unique one.
import { priorityToValue } from '@zamu/contracts';
import { type SQL, sql } from 'drizzle-orm';

/** Tasks of this priority and above sort before the project's level counts. */
const ANY_PROJECT_FROM = sql.raw(String(priorityToValue('high')));

/** What a project without a position compares as: the largest integer, after every position. */
const UNRANKED = sql.raw('2147483647');

/** One sort key. No key is ever null. */
export interface PriorityOrderKey {
  /** The expression to sort by, and to select when a cursor needs a row's value. */
  column: SQL;
  dir: 'asc' | 'desc';
  /** The Postgres type of `column`; cast cursor values to it. */
  type: 'smallint' | 'integer';
}

/**
 * The four sort keys, in order. `task` and `project` are the aliases (or table names) under which the
 * query reads them: `task` needs priority, `project` needs priority and priority_position.
 */
export function priorityOrder(task: string, project: string): PriorityOrderKey[] {
  const t = sql.identifier(task);
  const p = sql.identifier(project);
  return [
    {
      column: sql`case when ${t}.priority >= ${ANY_PROJECT_FROM} then ${t}.priority else 0 end`,
      dir: 'desc',
      type: 'integer',
    },
    { column: sql`${p}.priority`, dir: 'desc', type: 'smallint' },
    { column: sql`${t}.priority`, dir: 'desc', type: 'smallint' },
    { column: sql`coalesce(${p}.priority_position, ${UNRANKED})`, dir: 'asc', type: 'integer' },
  ];
}
