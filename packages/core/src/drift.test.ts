// M10 status drift: the rule for each kind and what it leaves out, the same verdict from the list's
// drift field (driftOf) and the drift filter (SQL) over every combination of status, items, age,
// comments and check-again day, and Home's drift group on Mine and Everyone.
import { type Home, type HomeGroupKey, TASK_STATUSES } from '@zamu/contracts';
import type { schema } from '@zamu/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { addCalendarDays, type ClockContext, todayIn } from './cycles';
import { driftOf } from './drift';
import { getHome, getHomeCounts } from './home';
import { createProject } from './projects';
import { listTasks } from './tasks';
import {
  createCommentRow,
  createTaskItemRows,
  createTaskRow,
  createWorld,
  keyActor,
  projectRow,
  randomProjectKey,
  scopeOf,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';

const NOW = new Date('2026-11-20T10:00:00.000Z');
const DAY = 86_400_000;
const ago = (days: number) => new Date(NOW.getTime() - days * DAY);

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

type TaskRow = typeof schema.task.$inferSelect;
type TaskValues = Partial<typeof schema.task.$inferInsert>;
type Items = Parameters<typeof createTaskItemRows>[3];

const CHECKED = { text: 'Checked', state: 'checked' } as const;
const WAIVED = { text: 'Waived', state: 'waived', waivedReason: 'Not needed' } as const;

/** A world with one project, and `add` to put a task with criteria in it. */
async function setup() {
  const world = await createWorld(ctx.db);
  const key = randomProjectKey();
  await createProject(ctx, world.ownerActor, { key, name: 'Harbor' });
  const project = await projectRow(ctx.db, world.workspaceId, key);
  const add = async (values: TaskValues, criteria: Items = []): Promise<TaskRow> => {
    const row = await createTaskRow(ctx.db, project.id, {
      createdById: world.owner.id,
      updatedAt: ago(1),
      ...values,
    });
    if (criteria.length > 0) await createTaskItemRows(ctx.db, row.id, 'criterion', criteria);
    return row;
  };
  const keyOf = (row: TaskRow) => `${key}-${row.number}`;
  return { world, key, project, add, keyOf };
}

/** Every page of a list, so tests may hold more tasks than one page. */
async function listAll(world: World, input: Parameters<typeof listTasks>[2]) {
  const items: Awaited<ReturnType<typeof listTasks>>['items'] = [];
  let cursor: string | undefined;
  do {
    const page = await listTasks(clocked, world.memberActor, { ...input, limit: 100, cursor });
    items.push(...page.items);
    cursor = page.nextCursor ?? undefined;
  } while (cursor);
  return items;
}

describe('driftOf', () => {
  const none = { open: 0, settled: 0, waived: 0, total: 0 };
  const facts = {
    status: 'in_progress' as const,
    hiddenAt: null,
    archivedAt: null,
    checkAgainOn: null,
    updatedAt: ago(8),
    lastCommentAt: null,
    criteria: none,
    done: none,
  };
  const clock = { now: NOW, today: '2026-11-20' };

  it('is quiet after 7 days, not at exactly 7', () => {
    expect(driftOf(facts, clock)).toEqual({ kind: 'quiet', since: ago(8) });
    expect(driftOf({ ...facts, updatedAt: ago(7) }, clock)).toBeNull();
    expect(driftOf({ ...facts, updatedAt: new Date(ago(7).getTime() - 1) }, clock)?.kind).toBe('quiet');
  });

  it('reads criteria and done items together', () => {
    const open = { open: 1, settled: 1, waived: 0, total: 2 };
    const settled = { open: 0, settled: 2, waived: 1, total: 2 };
    expect(driftOf({ ...facts, status: 'todo', criteria: settled }, clock)?.kind).toBe('settled');
    expect(driftOf({ ...facts, status: 'todo', criteria: settled, done: open }, clock)?.kind).toBe('started');
  });
});

describe('the drift filter and field of the task list', () => {
  it('finds each kind, unassigned tasks included, and leaves out the rest', async () => {
    const { world, key, project, add, keyOf } = await setup();
    const settled = await add({ status: 'in_progress', assigneeId: world.member.id }, [CHECKED, CHECKED]);
    const waivedOnly = await add({ status: 'todo' }, [WAIVED]);
    const started = await add({ status: 'backlog' }, [CHECKED, 'Open']);
    const quiet = await add({ status: 'in_progress', updatedAt: ago(9) });
    const commented = await add({ status: 'in_progress', updatedAt: ago(20) });
    await createCommentRow(ctx.db, scopeOf(project), {
      taskId: commented.id,
      authorId: world.owner.id,
      createdAt: ago(8),
    });
    const readyAgain = await add({
      status: 'in_progress',
      updatedAt: ago(10),
      checkAgainOn: day(0),
      checkAgainReason: 'Ask the bank',
    });
    // None of these drift: expected to wait, touched by a comment, a waived item next to an open one,
    // nothing checked, handed over, finished.
    await add({
      status: 'in_progress',
      updatedAt: ago(30),
      checkAgainOn: day(1),
      checkAgainReason: 'Waiting for the bank',
    });
    const answered = await add({ status: 'in_progress', updatedAt: ago(30) });
    await createCommentRow(ctx.db, scopeOf(project), {
      taskId: answered.id,
      authorId: world.owner.id,
      createdAt: ago(2),
    });
    await add({ status: 'todo' }, [WAIVED, 'Open']);
    await add({ status: 'todo' }, ['Open']);
    await add({ status: 'in_review' }, [CHECKED]);
    await add({ status: 'done' }, [CHECKED]);
    await add({ status: 'canceled', updatedAt: ago(30) }, [CHECKED]);
    // Nor do archived and hidden tasks, even when asked for.
    await add({ status: 'in_progress', updatedAt: ago(30), archivedAt: NOW }, [CHECKED]);
    await add({ status: 'in_progress', updatedAt: ago(30), hiddenAt: NOW }, [CHECKED]);

    const find = async (drift: 'any' | 'settled' | 'started' | 'quiet') =>
      (await listAll(world, { project: key, drift })).map((item) => item.key).sort();
    const byKind = {
      settled: [keyOf(settled), keyOf(waivedOnly)].sort(),
      started: [keyOf(started)],
      quiet: [keyOf(quiet), keyOf(commented), keyOf(readyAgain)].sort(),
    };
    expect(await find('settled')).toEqual(byKind.settled);
    expect(await find('started')).toEqual(byKind.started);
    expect(await find('quiet')).toEqual(byKind.quiet);
    expect(await find('any')).toEqual(Object.values(byKind).flat().sort());
    expect((await listAll(world, { project: key, drift: ['settled', 'started'] })).length).toBe(3);
    expect(await listAll(world, { project: key, drift: 'any', archived: 'only' })).toEqual([]);

    const items = await listAll(world, { project: key, drift: 'any' });
    const driftOfKey = (row: TaskRow) => items.find((item) => item.key === keyOf(row))?.drift;
    expect(driftOfKey(settled)).toEqual({ kind: 'settled', since: null });
    expect(driftOfKey(started)).toEqual({ kind: 'started', since: null });
    expect(driftOfKey(quiet)).toEqual({ kind: 'quiet', since: ago(9).toISOString() });
    // The comment touched it last.
    expect(driftOfKey(commented)).toEqual({ kind: 'quiet', since: ago(8).toISOString() });
    const archived = await listAll(world, { project: key, archived: 'only' });
    expect(archived.map((item) => item.drift)).toEqual([null]);
  });

  it('gives the same answer in SQL and for loaded rows, over every combination', async () => {
    const { world, key, project, add } = await setup();
    const checklists: Items[] = [[], ['Open'], [CHECKED], [WAIVED], [CHECKED, 'Open'], [WAIVED, 'Open']];
    const ages = [1, 7, 7.001, 12];
    let count = 0;
    for (const status of TASK_STATUSES) {
      for (const checklist of checklists) {
        for (const age of ages) {
          const checkAgainOn = [null, day(0), day(1)][count % 3] ?? null;
          const row = await add(
            {
              status,
              updatedAt: ago(age),
              checkAgainOn,
              checkAgainReason: checkAgainOn ? 'Later' : null,
            },
            checklist,
          );
          if (count % 5 === 0) {
            await createCommentRow(ctx.db, scopeOf(project), {
              taskId: row.id,
              authorId: world.owner.id,
              createdAt: ago(count % 2 === 0 ? 3 : 9),
            });
          }
          count++;
        }
      }
    }
    const all = await listAll(world, { project: key });
    expect(all).toHaveLength(count);
    const kinds = new Set<string>();
    for (const drift of ['settled', 'started', 'quiet'] as const) {
      const fromField = all.filter((item) => item.drift?.kind === drift).map((item) => item.key);
      const fromFilter = (await listAll(world, { project: key, drift })).map((item) => item.key);
      expect(fromFilter.sort()).toEqual(fromField.sort());
      if (fromField.length > 0) kinds.add(drift);
    }
    expect([...kinds]).toEqual(['settled', 'started', 'quiet']);
    // Home's Everyone tab draws from the same SQL.
    const home = await getHome(clocked, world.memberActor, { tab: 'everyone' });
    const others = home.groups.filter((group) => group.key !== 'drift').flatMap((group) => group.items);
    const claimed = new Set(others.map((item) => item.task.key));
    const drifting = all.filter((item) => item.drift && !claimed.has(item.key));
    expect(home.groups.find((group) => group.key === 'drift')?.total).toBe(drifting.length);
  }, 60_000);

  it("never returns another workspace's tasks, or projects outside the key", async () => {
    const mine = await setup();
    const theirs = await setup();
    await theirs.add({ status: 'in_progress', updatedAt: ago(30) }, [CHECKED]);
    await mine.add({ status: 'in_progress', updatedAt: ago(30) });
    const items = await listAll(mine.world, { drift: 'any' });
    expect(items.map((item) => item.project.key)).toEqual([mine.key]);
    await expect(
      listTasks(clocked, mine.world.memberActor, { project: theirs.key, drift: 'any' }),
    ).rejects.toThrow(/not found/);
    const scoped = keyActor(mine.world, { projects: [crypto.randomUUID()], access: 'read' });
    expect((await listTasks(clocked, scoped, { drift: 'any' })).items).toEqual([]);
  });
});

describe("Home's drift group", () => {
  let world: World;
  let mine: Home;
  let everyone: Home;
  const t = {} as Record<
    'quiet' | 'agents' | 'agentMade' | 'started' | 'mineMade' | 'theirs' | 'overdue' | 'calm' | 'archived',
    TaskRow
  >;
  let k: (name: keyof typeof t) => string;

  const group = (home: Home, key: HomeGroupKey) => {
    const found = home.groups.find((g) => g.key === key);
    if (!found) throw new Error(`no group ${key}`);
    return found;
  };
  const keysOf = (home: Home, key: HomeGroupKey) => group(home, key).items.map((item) => item.task.key);

  beforeAll(async () => {
    const made = await setup();
    world = made.world;
    const { add, keyOf } = made;
    k = (name) => keyOf(t[name]);
    const me = world.member.id;
    t.quiet = await add({ status: 'in_progress', assigneeId: me, updatedAt: ago(9) });
    t.agents = await add({ status: 'in_progress', assigneeId: world.agent.id }, [CHECKED]);
    t.agentMade = await add({ status: 'todo', createdById: world.agent.id }, [WAIVED]);
    t.started = await add({ status: 'todo', assigneeId: me }, [CHECKED, 'Open']);
    t.mineMade = await add({ status: 'in_progress', createdById: me, updatedAt: ago(40) });
    t.theirs = await add({ status: 'in_progress', assigneeId: world.owner.id, updatedAt: ago(50) });
    t.overdue = await add({ status: 'in_progress', assigneeId: me, dueDate: day(-1) }, [CHECKED]);
    t.calm = await add({ status: 'in_progress', assigneeId: me });
    t.archived = await add({ status: 'in_progress', assigneeId: me, updatedAt: ago(9), archivedAt: NOW });
    mine = await getHome(clocked, world.memberActor, { tab: 'mine' });
    everyone = await getHome(clocked, world.memberActor, { tab: 'everyone' });
  });

  it('sits before Assigned on Mine: my tasks, my agents’ and unassigned ones I or they made', () => {
    const order = mine.groups.map((g) => g.key);
    expect(order.indexOf('drift')).toBe(order.indexOf('assigned') - 1);
    const items = keysOf(mine, 'drift');
    expect(items.slice(0, 2).sort()).toEqual([k('agents'), k('agentMade')].sort());
    expect(items[2]).toBe(k('started'));
    expect(items.slice(3).sort()).toEqual([k('quiet'), k('mineMade')].sort());
    expect(keysOf(mine, 'assigned')).toEqual([k('calm')]);
  });

  it('is the last group on Everyone, with the tasks no other group took', () => {
    expect(everyone.groups.at(-1)?.key).toBe('drift');
    expect(keysOf(everyone, 'drift').sort()).toEqual(
      [k('quiet'), k('agents'), k('agentMade'), k('started'), k('mineMade'), k('theirs')].sort(),
    );
    expect(keysOf(everyone, 'overdue')).toEqual([k('overdue')]);
  });

  it('gives the reason for the pill, and a pill on rows other groups show', () => {
    const reasonOf = (name: keyof typeof t) =>
      group(mine, 'drift').items.find((item) => item.task.key === k(name))?.reason;
    expect(reasonOf('agents')).toEqual({ kind: 'drift', drift: 'settled', since: null });
    expect(reasonOf('started')).toEqual({ kind: 'drift', drift: 'started', since: null });
    expect(reasonOf('quiet')).toEqual({ kind: 'drift', drift: 'quiet', since: ago(9).toISOString() });
    for (const item of group(mine, 'drift').items) {
      expect(item.task.drift?.kind).toBe((item.reason as { drift: string }).drift);
      expect(item.pills.some((pill) => pill.kind === 'drift')).toBe(false);
    }
    const overdue = group(mine, 'overdue').items.find((item) => item.task.key === k('overdue'));
    expect(overdue?.pills).toContainEqual({ kind: 'drift', drift: 'settled', since: null });
  });

  it('is not counted on a tab or in the sidebar', async () => {
    expect(group(mine, 'drift').total).toBe(5);
    expect(mine.counts.mine).toBe(1);
    expect(mine.counts.everyone).toBe(1);
    expect((await getHomeCounts(clocked, world.memberActor)).total).toBe(1);
  });
});
