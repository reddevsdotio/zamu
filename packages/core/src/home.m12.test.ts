// M12 Home: the order of priority-order.ts (task and project priority) inside the groups. Assigned puts
// it before the due date, the dated groups after their date, and the groups that sort by time ignore it.
// With every project Normal and unranked, only Assigned differs from 0.17.0.
import type { Home, HomeGroupKey, HomeTab, Priority, ProjectPriority } from '@zamu/contracts';
import { priorityToValue, projectPriorityToValue } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addCalendarDays, type ClockContext, todayIn } from './cycles';
import { getHome } from './home';
import { createProject } from './projects';
import {
  addTaskBlockers,
  createCommentRow,
  createTaskItemRows,
  createTaskRow,
  createWorld,
  projectRow,
  randomProjectKey,
  scopeOf,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';

// A Friday, so the days up to Sunday are due this week.
const NOW = new Date('2026-11-20T10:00:00.000Z');
const DAY = 86_400_000;

let ctx: TestContext;
let clocked: TestContext & ClockContext;

beforeAll(() => {
  ctx = testContext();
  clocked = { ...ctx, timeZone: 'UTC', now: () => NOW };
});
afterAll(async () => {
  await ctx?.close();
});

const day = (days: number) => addCalendarDays(todayIn(clocked), days);
const daysAgo = (days: number) => new Date(NOW.getTime() - days * DAY);

type ProjectRow = Awaited<ReturnType<typeof projectRow>>;
type TaskValues = Partial<typeof schema.task.$inferInsert>;

/** The titles of a group's rows, in order. */
function titles(home: Home, key: HomeGroupKey): string[] {
  const group = home.groups.find((entry) => entry.key === key);
  if (!group) throw new Error(`no group ${key}`);
  return group.items.map((item) => item.task.title);
}

async function newProject(
  world: World,
  level: ProjectPriority = 'normal',
  position: number | null = null,
): Promise<ProjectRow> {
  const key = randomProjectKey();
  await createProject(ctx, world.ownerActor, { key, name: `Project ${key}` });
  await setLevel(await projectRow(ctx.db, world.workspaceId, key), level, position);
  return projectRow(ctx.db, world.workspaceId, key);
}

async function setLevel(project: ProjectRow, level: ProjectPriority, position: number | null = null) {
  await ctx.db
    .update(schema.project)
    .set({ priority: projectPriorityToValue(level), priorityPosition: position })
    .where(eq(schema.project.id, project.id));
}

/** A task created by the owner, with the title the tests name it by. */
function newTask(world: World, project: ProjectRow, title: string, priority: Priority, values: TaskValues) {
  return createTaskRow(ctx.db, project.id, {
    createdById: world.owner.id,
    title,
    priority: priorityToValue(priority),
    updatedAt: daysAgo(1),
    ...values,
  });
}

describe('projects with levels and positions', () => {
  let world: World;
  let assigned: string[];
  let mine: Home;
  let everyone: Home;

  beforeAll(async () => {
    world = await createWorld(ctx.db);
    const me = world.member.id;
    const high = await newProject(world, 'high');
    const first = await newProject(world, 'normal', 0);
    const second = await newProject(world, 'normal', 1);
    const unranked = await newProject(world, 'normal');
    const low = await newProject(world, 'low');
    const add = (project: ProjectRow, title: string, priority: Priority, values: TaskValues = {}) =>
      newTask(world, project, title, priority, { assigneeId: me, ...values });

    // Assigned, in an order that is not the expected one.
    await add(low, 'low project, none, due soonest', 'none', { dueDate: day(3) });
    await add(low, 'low project, medium', 'medium');
    await add(unranked, 'unranked project, medium', 'medium');
    await add(second, 'second project, medium', 'medium');
    await add(first, 'first project, low', 'low');
    await add(first, 'first project, medium, undated', 'medium');
    await add(first, 'first project, medium, due later', 'medium', { dueDate: day(12) });
    await add(first, 'first project, medium, due sooner', 'medium', { dueDate: day(8) });
    await add(high, 'high project, none', 'none');
    await add(high, 'high project, low', 'low');
    await add(high, 'high project, medium', 'medium');
    await add(low, 'low project, high', 'high');
    await add(first, 'first project, high', 'high');
    await add(high, 'high project, high', 'high');
    await add(low, 'low project, urgent', 'urgent');

    // Overdue and Due this week: the day decides, the order only breaks ties.
    await add(high, 'overdue, later day, high project', 'urgent', { dueDate: day(-1) });
    await add(low, 'overdue, earlier day', 'none', { dueDate: day(-5) });
    await add(first, 'overdue, later day, first project', 'medium', { dueDate: day(-1) });
    await add(high, 'overdue, later day, high project, low', 'low', { dueDate: day(-1) });
    const theirs = { assigneeId: world.owner.id };
    await add(high, 'this week, later day, high project', 'urgent', { ...theirs, dueDate: day(1) });
    await add(low, 'this week, earlier day', 'none', { ...theirs, dueDate: day(0) });
    await add(first, 'this week, later day, first project', 'medium', { ...theirs, dueDate: day(1) });
    await add(high, 'this week, later day, high project, low', 'low', { ...theirs, dueDate: day(1) });

    mine = await getHome(clocked, world.memberActor, { tab: 'mine' });
    everyone = await getHome(clocked, world.memberActor, { tab: 'everyone' });
    assigned = titles(mine, 'assigned');
  });

  const before = (a: string, b: string) => {
    expect(assigned).toContain(a);
    expect(assigned).toContain(b);
    expect(assigned.indexOf(a)).toBeLessThan(assigned.indexOf(b));
  };

  it('puts a High task of a Low project before a Medium task of a High project in Assigned', () => {
    before('low project, high', 'high project, medium');
  });

  it('puts a Low task of a High project before a Medium task of a Normal project in Assigned', () => {
    before('high project, low', 'first project, medium, due sooner');
  });

  it('puts the order before the due date in Assigned', () => {
    expect(assigned).toEqual([
      'low project, urgent',
      'high project, high',
      'first project, high',
      'low project, high',
      'high project, medium',
      'high project, low',
      'high project, none',
      'first project, medium, due sooner',
      'first project, medium, due later',
      'first project, medium, undated',
      'second project, medium',
      'unranked project, medium',
      'first project, low',
      'low project, medium',
      'low project, none, due soonest',
    ]);
  });

  it('puts the due date before the order in Overdue and Due this week', () => {
    expect(titles(mine, 'overdue')).toEqual([
      'overdue, earlier day',
      'overdue, later day, high project',
      'overdue, later day, high project, low',
      'overdue, later day, first project',
    ]);
    expect(titles(everyone, 'dueThisWeek')).toEqual([
      'this week, earlier day',
      'this week, later day, high project',
      'this week, later day, high project, low',
      'this week, later day, first project',
    ]);
  });
});

describe('two High projects', () => {
  it('follow their positions inside a task priority, and not before it', async () => {
    const world = await createWorld(ctx.db);
    // The second project is older and its task newer, so neither age can pass for the position.
    const second = await newProject(world, 'high', 1);
    const first = await newProject(world, 'high', 0);
    const me = { assigneeId: world.member.id };
    await newTask(world, first, 'first project, low', 'low', { ...me, updatedAt: daysAgo(0) });
    await newTask(world, first, 'first project, medium', 'medium', { ...me, updatedAt: daysAgo(5) });
    await newTask(world, second, 'second project, medium', 'medium', { ...me, updatedAt: daysAgo(1) });
    expect(titles(await getHome(clocked, world.memberActor, { tab: 'mine' }), 'assigned')).toEqual([
      'first project, medium',
      'second project, medium',
      'first project, low',
    ]);
  });
});

describe('every other group, before and after projects get a level', () => {
  const TABS = ['mine', 'everyone', 'agents'] as const satisfies readonly HomeTab[];
  let world: World;
  /** Home on each tab with both projects Normal and unranked, then with a High and b Low. */
  let flat: Record<HomeTab, Home>;
  let levelled: Record<HomeTab, Home>;

  const read = async () =>
    Object.fromEntries(
      await Promise.all(
        TABS.map(async (tab) => [tab, await getHome(clocked, world.memberActor, { tab })] as const),
      ),
    ) as Record<HomeTab, Home>;

  // Each group has the same four tasks: a Low one in project a, and in project b a High one and two
  // Medium ones, which the group's own key tells apart.
  beforeAll(async () => {
    world = await createWorld(ctx.db);
    const a = await newProject(world);
    const b = await newProject(world);
    const me = { assigneeId: world.member.id };
    const owner = { assigneeId: world.owner.id };
    const agent = { assigneeId: world.agent.id };

    const mentioned = async (
      project: ProjectRow,
      title: string,
      priority: Priority,
      at: Date,
      author = world.owner.id,
      person = world.member.id,
    ) => {
      const row = await newTask(world, project, title, priority, owner);
      const comment = await createCommentRow(ctx.db, scopeOf(project), {
        taskId: row.id,
        authorId: author,
        createdAt: at,
      });
      await ctx.db.insert(schema.commentMention).values({ commentId: comment.id, userId: person });
    };
    await mentioned(b, 'medium, older', 'medium', daysAgo(3));
    await mentioned(a, 'low in a', 'low', daysAgo(1));
    await mentioned(b, 'medium, newer', 'medium', daysAgo(2));
    await mentioned(b, 'high', 'high', daysAgo(4));

    const blocker = await newTask(world, b, 'blocker', 'none', owner);
    for (const [project, title, priority, dueDate] of [
      [b, 'medium, undated', 'medium', null],
      [a, 'low in a', 'low', day(20)],
      [b, 'medium, dated', 'medium', day(10)],
      [b, 'high', 'high', null],
    ] as const) {
      const row = await newTask(world, project, title, priority, { ...me, dueDate });
      await addTaskBlockers(ctx.db, row.id, [blocker.id]);
    }

    for (const [project, title, priority, merged] of [
      [b, 'medium, older', 'medium', 3],
      [a, 'low in a', 'low', 1],
      [b, 'medium, newer', 'medium', 2],
      [b, 'high', 'high', 4],
    ] as const) {
      const at = daysAgo(merged);
      const row = await newTask(world, project, title, priority, {
        ...agent,
        status: 'done',
        mergedDoneAt: at,
        closedAt: at,
      });
      await createTaskItemRows(ctx.db, row.id, 'criterion', ['Still open']);
    }

    // The dated groups: the earlier day comes first, then three tasks of one day.
    for (const [project, title, priority, earlier] of [
      [b, 'high', 'high', false],
      [a, 'low in a', 'low', false],
      [b, 'medium', 'medium', false],
      [b, 'earlier day', 'none', true],
    ] as const) {
      await newTask(world, project, title, priority, {
        ...me,
        checkAgainOn: day(earlier ? -3 : -1),
        checkAgainReason: 'Ask again',
      });
      await newTask(world, project, title, priority, { ...me, dueDate: day(earlier ? -3 : -1) });
      await newTask(world, project, title, priority, { ...owner, dueDate: day(earlier ? 0 : 1) });
    }

    // Status out of date: a settled task comes before the quiet ones.
    const quiet = { ...me, status: 'in_progress', updatedAt: daysAgo(20) } as const;
    await newTask(world, b, 'quiet, medium', 'medium', quiet);
    await newTask(world, a, 'quiet, low in a', 'low', quiet);
    await newTask(world, b, 'quiet, high', 'high', quiet);
    const settled = await newTask(world, b, 'settled, none', 'none', me);
    await createTaskItemRows(ctx.db, settled.id, 'criterion', [{ text: 'Ok', state: 'checked' }]);

    // The groups that sort by time. The Urgent task of project a is never first.
    for (const [project, title, priority, moved] of [
      [a, 'urgent in a, 5 days', 'urgent', 5],
      [b, 'none, 2 days', 'none', 2],
      [b, 'medium, 3 days', 'medium', 3],
      [a, 'urgent in a, 10 days', 'urgent', 10],
      [b, 'none, 30 days', 'none', 30],
      [b, 'medium, 20 days', 'medium', 20],
    ] as const) {
      await newTask(world, project, title, priority, {
        ...agent,
        status: 'in_review',
        updatedAt: daysAgo(moved),
      });
    }
    await mentioned(b, 'question, 4 days', 'low', daysAgo(4), world.agent.id, world.owner.id);

    flat = await read();
    await setLevel(a, 'high');
    await setLevel(b, 'low');
    levelled = await read();
  });

  it('keeps Review, Older than a week and Waiting by time, whatever the levels', () => {
    for (const home of [flat, levelled]) {
      for (const tab of ['mine', 'everyone'] as const) {
        expect(titles(home[tab], 'review')).toEqual([
          'none, 2 days',
          'medium, 3 days',
          'urgent in a, 5 days',
        ]);
        expect(titles(home[tab], 'reviewOlder')).toEqual([
          'none, 30 days',
          'medium, 20 days',
          'urgent in a, 10 days',
        ]);
      }
      expect(titles(home.agents, 'waiting')).toEqual([
        'none, 2 days',
        'medium, 3 days',
        'question, 4 days',
        'urgent in a, 5 days',
        'urgent in a, 10 days',
        'medium, 20 days',
        'none, 30 days',
      ]);
    }
  });

  it('keeps the order of 0.17.0 in every group but Assigned while all projects are Normal and unranked', () => {
    const { mine, everyone } = flat;
    expect(titles(mine, 'mentions')).toEqual(['high', 'medium, newer', 'medium, older', 'low in a']);
    for (const home of [mine, everyone]) {
      expect(titles(home, 'blocked')).toEqual(['high', 'medium, dated', 'medium, undated', 'low in a']);
      expect(titles(home, 'mergedOpen')).toEqual(['high', 'medium, newer', 'medium, older', 'low in a']);
      expect(titles(home, 'overdue')).toEqual(['earlier day', 'high', 'medium', 'low in a']);
      expect(titles(home, 'drift')).toEqual([
        'settled, none',
        'quiet, high',
        'quiet, medium',
        'quiet, low in a',
      ]);
    }
    expect(titles(mine, 'checkAgain')).toEqual(['earlier day', 'high', 'medium', 'low in a']);
    expect(titles(everyone, 'dueThisWeek')).toEqual(['earlier day', 'high', 'medium', 'low in a']);
  });

  it('moves the tasks of a High project up in those groups, after their date or kind and after High tasks', () => {
    const { mine, everyone } = levelled;
    expect(titles(mine, 'mentions')).toEqual(['high', 'low in a', 'medium, newer', 'medium, older']);
    for (const home of [mine, everyone]) {
      expect(titles(home, 'blocked')).toEqual(['high', 'low in a', 'medium, dated', 'medium, undated']);
      expect(titles(home, 'mergedOpen')).toEqual(['high', 'low in a', 'medium, newer', 'medium, older']);
      expect(titles(home, 'overdue')).toEqual(['earlier day', 'high', 'low in a', 'medium']);
      expect(titles(home, 'drift')).toEqual([
        'settled, none',
        'quiet, high',
        'quiet, low in a',
        'quiet, medium',
      ]);
    }
    expect(titles(mine, 'checkAgain')).toEqual(['earlier day', 'high', 'low in a', 'medium']);
    expect(titles(everyone, 'dueThisWeek')).toEqual(['earlier day', 'high', 'low in a', 'medium']);
  });
});
