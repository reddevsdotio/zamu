// The order of tasks across projects against Postgres: tasks of every priority in projects of every
// level, with and without a position, compared with an order written by hand, and paged through with
// a keyset comparison built from the same keys. comparePriorityOrder of @zamu/contracts, the same rule
// as a function, is compared with the SQL over the same rows, whole and pair by pair.
import {
  comparePriorityOrder,
  type Priority,
  type PriorityOrderRow,
  type ProjectPriority,
  priorityFromValue,
  projectPriorityFromValue,
  projectPriorityToValue,
} from '@zamu/contracts';
import { schema } from '@zamu/db';
import { and, eq, or, type SQL, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type PriorityOrderKey, priorityOrder } from './priority-order';
import { createTaskRow, createWorld, type TestContext, testContext, type World } from './testing/fixtures';

/** The keys disagree with the positions, so an order by key can't pass for the right one. */
const PROJECTS: [key: string, level: ProjectPriority, position: number | null][] = [
  ['ZED', 'high', 0],
  ['ALF', 'high', 1],
  ['MID', 'high', null],
  ['BET', 'high', null],
  ['NOW', 'normal', 0],
  ['NAP', 'normal', null],
  ['LOW', 'low', 3],
  ['LAG', 'low', null],
];

const TASKS = { none: 0, low: 1, medium: 2, high: 3, urgent: 4 };

/** Ties (BET and MID, both High without a position) go by project key, the tests' own last key. */
const EXPECTED = [
  // Urgent, then High, from any project: by level, then by position.
  ...['ZED urgent', 'ALF urgent', 'BET urgent', 'MID urgent'],
  ...['NOW urgent', 'NAP urgent', 'LOW urgent', 'LAG urgent'],
  ...['ZED high', 'ALF high', 'BET high', 'MID high', 'NOW high', 'NAP high', 'LOW high', 'LAG high'],
  // High projects.
  ...['ZED medium', 'ALF medium', 'BET medium', 'MID medium'],
  ...['ZED low', 'ALF low', 'BET low', 'MID low'],
  ...['ZED none', 'ALF none', 'BET none', 'MID none'],
  // Normal projects.
  ...['NOW medium', 'NAP medium', 'NOW low', 'NAP low', 'NOW none', 'NAP none'],
  // Low projects.
  ...['LOW medium', 'LAG medium', 'LOW low', 'LAG low', 'LOW none', 'LAG none'],
];

let ctx: TestContext;
let world: World;

beforeAll(async () => {
  ctx = testContext();
  world = await createWorld(ctx.db);
  // The tasks go in from the last expected to the first, so insertion order can't pass either.
  for (const [key, level, position] of [...PROJECTS].reverse()) {
    const [project] = await ctx.db
      .insert(schema.project)
      .values({
        workspaceId: world.workspaceId,
        key,
        name: key,
        priority: projectPriorityToValue(level),
        priorityPosition: position,
      })
      .returning();
    if (!project) throw new Error('project insert failed');
    for (const [name, priority] of Object.entries(TASKS)) {
      await createTaskRow(ctx.db, project.id, {
        createdById: world.owner.id,
        title: `${key} ${name}`,
        priority,
      });
    }
  }
});
afterAll(async () => {
  await ctx?.close();
});

const KEYS = priorityOrder('t', 'p');
/** The order is not total, so a caller adds its own last key. */
const LAST = sql`p.key`;
const ORDER_BY = sql.join(
  [...KEYS.map((key) => sql`${key.column} ${sql.raw(key.dir)}`), sql`${LAST} asc`],
  sql`, `,
);

interface OrderRow extends Record<string, unknown> {
  title: string;
  key: string;
  values: number[];
}

async function read(where: SQL, limit = 100): Promise<OrderRow[]> {
  const result = await ctx.db.execute<OrderRow>(sql`
    select t.title, p.key, array[${sql.join(
      KEYS.map((key) => key.column),
      sql`, `,
    )}]::integer[] as values
    from task t join project p on p.id = t.project_id
    where p.workspace_id = ${world.workspaceId}::uuid and ${where}
    order by ${ORDER_BY} limit ${limit}`);
  return result.rows;
}

/** The rows after one with these values: a key further on with every earlier key equal. */
function after(keys: PriorityOrderKey[], values: number[], lastKey: string): SQL {
  const equal: SQL[] = [];
  const clauses = keys.map((key, index) => {
    const value = sql`${values[index]}::${sql.raw(key.type)}`;
    const clause = and(...equal, sql`${key.column} ${sql.raw(key.dir === 'asc' ? '>' : '<')} ${value}`);
    equal.push(sql`${key.column} = ${value}`);
    return clause;
  });
  return or(...clauses, and(...equal, sql`${LAST} > ${lastKey}`)) as SQL;
}

describe('priorityOrder', () => {
  it('puts Urgent and High tasks of any project first, then goes by level, task priority and position', async () => {
    const rows = await read(sql`true`);
    expect(rows.map((row) => row.title)).toEqual(EXPECTED);
    expect(EXPECTED).toHaveLength(PROJECTS.length * Object.keys(TASKS).length);
  });

  it('pages with a keyset comparison, each task once and in order', async () => {
    const pages: string[][] = [];
    let where = sql`true`;
    for (;;) {
      const page = await read(where, 7);
      if (page.length === 0) break;
      pages.push(page.map((row) => row.title));
      const last = page.at(-1) as OrderRow;
      where = after(KEYS, last.values, last.key);
    }
    expect(pages.flat()).toEqual(EXPECTED);
    expect(pages).toHaveLength(6);
  });

  it('is the order of comparePriorityOrder, for every two tasks', async () => {
    // tail by title, so it agrees with no other key, and the same last key for both sides.
    const result = await ctx.db.execute<{
      title: string;
      task: number;
      project: number;
      position: number | null;
      tail: number;
    }>(sql`
      select x.* from (
        select t.title, t.priority as task, p.priority as project, p.priority_position as position,
          (row_number() over (order by t.title))::integer as tail, t.id as task_id, p.id as project_id
        from task t join project p on p.id = t.project_id
        where p.workspace_id = ${world.workspaceId}::uuid) x
      join task t on t.id = x.task_id join project p on p.id = x.project_id
      order by ${sql.join(
        KEYS.map((key) => sql`${key.column} ${sql.raw(key.dir)}`),
        sql`, `,
      )}, x.tail`);
    const rows = result.rows.map((row) => ({
      title: row.title,
      priority: priorityFromValue(row.task) as Priority,
      projectPriority: projectPriorityFromValue(row.project),
      projectPosition: row.position,
      tail: row.tail,
    })) satisfies (PriorityOrderRow & { title: string })[];
    expect(rows).toHaveLength(EXPECTED.length);
    const byTitle = [...rows].sort((a, b) => a.title.localeCompare(b.title));
    expect(byTitle.sort(comparePriorityOrder).map((row) => row.title)).toEqual(rows.map((row) => row.title));
    for (const [i, a] of rows.entries()) {
      for (const [j, b] of rows.entries()) {
        expect(Math.sign(comparePriorityOrder(a, b)), `${a.title} and ${b.title}`).toBe(Math.sign(i - j));
      }
    }
  });

  it('names the Postgres type of each key', async () => {
    const result = await ctx.db.execute<{ types: string[] }>(sql`
      select array[${sql.join(
        KEYS.map((key) => sql`pg_typeof(${key.column})::text`),
        sql`, `,
      )}] as types
      from task t join project p on p.id = t.project_id where p.workspace_id = ${world.workspaceId}::uuid limit 1`);
    expect(result.rows[0]?.types).toEqual(KEYS.map((key) => key.type));
  });

  it('reads tables by name too, and is the order by task priority while no project has a level', async () => {
    const plain = await createWorld(ctx.db);
    for (const key of ['ONE', 'TWO']) {
      const [project] = await ctx.db
        .insert(schema.project)
        .values({ workspaceId: plain.workspaceId, key, name: key })
        .returning();
      for (const priority of [2, 0, 4, 1, 3, 2]) {
        await createTaskRow(ctx.db, project?.id as string, { createdById: plain.owner.id, priority });
      }
    }
    const { task, project } = schema;
    const ids = async (order: SQL[]) =>
      (
        await ctx.db
          .select({ id: task.id })
          .from(task)
          .innerJoin(project, eq(project.id, task.projectId))
          .where(eq(project.workspaceId, plain.workspaceId))
          .orderBy(...order, sql`${task.id} desc`)
      ).map((row) => row.id);
    const keys = priorityOrder('task', 'project').map((key) => sql`${key.column} ${sql.raw(key.dir)}`);
    const before = await ids([sql`${task.priority} desc`]);
    expect(before).toHaveLength(12);
    expect(await ids(keys)).toEqual(before);
  });
});
