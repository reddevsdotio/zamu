// The task list across projects (M12): sort=priority and the default order follow the projects'
// priority, both page with keyset cursors over ranked and unranked projects, cursors from before M12
// are refused, and the list of one project keeps the order it had. priority-order.test.ts tests the
// order itself.
import { type ProjectPriority, projectPriorityToValue, type TaskListItem } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Invalid } from './errors';
import { listTasks } from './tasks';
import { createTaskRow, createWorld, type TestContext, testContext, type World } from './testing/fixtures';

type ListInput = Parameters<typeof listTasks>[2];

/** Two High projects with a position, one High and two Normal without, one Low with one. */
const PROJECTS: [key: string, level: ProjectPriority, position: number | null][] = [
  ['ZED', 'high', 0],
  ['ALF', 'high', 1],
  ['MID', 'high', null],
  ['NOW', 'normal', null],
  ['NAP', 'normal', null],
  ['LOW', 'low', 0],
];
const PRIORITIES = { none: 0, low: 1, medium: 2, high: 3, urgent: 4 };
const STATUSES = ['todo', 'in_progress'] as const;

/** NOW's tasks were updated after NAP's, so they come first where the two projects tie. */
const EXPECTED = [
  ...['ZED urgent', 'ALF urgent', 'MID urgent', 'NOW urgent', 'NAP urgent', 'LOW urgent'],
  ...['ZED high', 'ALF high', 'MID high', 'NOW high', 'NAP high', 'LOW high'],
  ...['ZED medium', 'ALF medium', 'MID medium', 'ZED low', 'ALF low', 'MID low'],
  ...['ZED none', 'ALF none', 'MID none'],
  ...['NOW medium', 'NAP medium', 'NOW low', 'NAP low', 'NOW none', 'NAP none'],
  ...['LOW medium', 'LOW low', 'LOW none'],
];

describe('tasks: the list across projects', () => {
  let ctx: TestContext;
  let world: World;

  /** One task of each priority in each status, in every project. */
  async function seed(target: World, projects: typeof PROJECTS) {
    for (const [index, [key, level, position]] of projects.entries()) {
      const [project] = await ctx.db
        .insert(schema.project)
        .values({
          workspaceId: target.workspaceId,
          key,
          name: key,
          priority: projectPriorityToValue(level),
          priorityPosition: position,
        })
        .returning();
      if (!project) throw new Error('project insert failed');
      for (const status of STATUSES) {
        for (const [name, priority] of Object.entries(PRIORITIES)) {
          await createTaskRow(ctx.db, project.id, {
            createdById: target.owner.id,
            title: `${key} ${name}`,
            status,
            priority,
          });
        }
      }
      // One microsecond apart per project, which the cursor has to keep. A project's own tasks tie, so
      // the id decides between them.
      await ctx.db
        .update(schema.task)
        .set({
          updatedAt: sql`'2026-12-01 10:00:00.123456Z'::timestamptz - ${index} * interval '1 microsecond'`,
        })
        .where(eq(schema.task.projectId, project.id));
    }
  }

  beforeAll(async () => {
    ctx = testContext();
    world = await createWorld(ctx.db);
    await seed(world, PROJECTS);
  });
  afterAll(async () => {
    await ctx?.close();
  });

  const list = (input: ListInput, target = world) => listTasks(ctx, target.memberActor, input);

  /** Every page of a listing, following nextCursor. */
  async function pages(input: ListInput, limit: number, target = world): Promise<TaskListItem[][]> {
    const result: TaskListItem[][] = [];
    let cursor: string | undefined;
    for (let i = 0; i < 100; i++) {
      const page = await list({ ...input, limit, cursor }, target);
      result.push(page.items);
      if (!page.nextCursor) return result;
      cursor = page.nextCursor;
    }
    throw new Error('too many pages');
  }

  /** Task ids in the order of 0.17.0, written out here so a change to the order can't change it too. */
  async function idsBefore(target: World, order: string, key?: string): Promise<string[]> {
    const result = await ctx.db.execute<{ id: string }>(sql`
      select t.id from task t join project p on p.id = t.project_id
      where p.workspace_id = ${target.workspaceId}::uuid ${key ? sql`and p.key = ${key}` : sql``}
      order by ${sql.raw(order)}`);
    return result.rows.map((row) => row.id);
  }
  const PRIORITY_BEFORE = 't.priority desc, t.updated_at desc, t.id desc';
  const LIST_BEFORE = `t.status, ${PRIORITY_BEFORE}`;

  it('sort=priority puts Urgent and High first, then goes by level, task priority and position', async () => {
    const { items } = await list({ sort: 'priority', limit: 200 });
    // Each title is there twice, once per status: this sort has no status grouping.
    expect(items.map((item) => item.title)).toEqual(EXPECTED.flatMap((title) => [title, title]));
  });

  it('the default order keeps the status first and uses the same order inside each status', async () => {
    const { items } = await list({ limit: 200 });
    expect(items.map((item) => `${item.status} ${item.title}`)).toEqual(
      STATUSES.flatMap((status) => EXPECTED.map((title) => `${status} ${title}`)),
    );
  });

  it.each([
    ['the default order', {}],
    ['sort=priority', { sort: 'priority' }],
  ] as const)('pages through %s, each task once, with ranked and unranked projects', async (_name, input) => {
    const whole = (await list({ ...input, limit: 200 })).items.map((item) => item.id);
    expect(new Set(whole).size).toBe(60);
    // Pages of 1 stop after every row, so each key has to carry the position once.
    for (const limit of [1, 7, 20]) {
      const read = await pages(input, limit);
      expect(read).toHaveLength(Math.ceil(60 / limit));
      expect(read.flat().map((item) => item.id)).toEqual(whole);
    }
  });

  it.each(['ZED', 'NOW', 'LOW'])('lists one project, %s, in the order of 0.17.0', async (key) => {
    for (const [input, order] of [
      [{ project: key }, LIST_BEFORE],
      [{ project: key, sort: 'priority' }, PRIORITY_BEFORE],
    ] as const) {
      const before = await idsBefore(world, order, key);
      expect(before).toHaveLength(10);
      expect((await list(input)).items.map((item) => item.id)).toEqual(before);
      expect((await pages(input, 3)).flat().map((item) => item.id)).toEqual(before);
    }
  });

  it('keeps the order of 0.17.0 across projects while every project is Normal and unranked', async () => {
    const plain = await createWorld(ctx.db);
    await seed(plain, [
      ['ONE', 'normal', null],
      ['TWO', 'normal', null],
    ]);
    const ids = async (input: ListInput) => (await list(input, plain)).items.map((item) => item.id);
    expect(await ids({})).toEqual(await idsBefore(plain, LIST_BEFORE));
    expect(await ids({ sort: 'priority' })).toEqual(await idsBefore(plain, PRIORITY_BEFORE));
  });

  it('refuses cursors from before M12 and cursors with values that do not fit', async () => {
    const id = crypto.randomUUID();
    const at = '2026-12-01 10:00:00.123456+00';
    const cursorOf = (values: unknown[]) => Buffer.from(JSON.stringify(values)).toString('base64url');
    const refused: [ListInput, unknown[]][] = [
      // The two shapes of 0.17.0.
      [{}, ['todo', 2, at, id]],
      [{ sort: 'priority' }, ['sort', 'priority', 2, at, id]],
      // A wrong status, a position past the largest integer, a missing value, a wrong date.
      [{}, ['list', 'someday', 0, 1, 2, 0, at, id]],
      [{}, ['list', 'todo', 0, 1, 2, 2 ** 31, at, id]],
      [{}, ['list', 'todo', 0, 1, 2, at, id]],
      [{}, ['list', 'todo', 0, 1, 2, 0, 'yesterday', id]],
      [{ sort: 'priority' }, ['sort', 'priority', 0, 1, 2, -1, at, id]],
    ];
    for (const [input, values] of refused) {
      await expect(list({ ...input, cursor: cursorOf(values) }), JSON.stringify(values)).rejects.toThrow(
        Invalid,
      );
    }
    // The same values in the right shape are accepted.
    await list({ cursor: cursorOf(['list', 'todo', 0, 1, 2, 2 ** 31 - 1, at, id]) });
    await list({ sort: 'priority', cursor: cursorOf(['sort', 'priority', 0, 1, 2, 0, at, id]) });
  });
});
