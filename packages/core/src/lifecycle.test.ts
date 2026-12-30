// The life cycle report (M11, PM-78) against Postgres. Times are worked out by hand: a fixture's
// moves are given in hours after T0, and every expected number is written out, never computed.
import type { TaskLifecycle, TaskStatus } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { StoredChange } from './activity';
import { archiveTasks } from './archive';
import type { Actor } from './authz';
import { refreshBacklogSource } from './backlog/refresh';
import {
  configFile,
  createMirror,
  FakeProvider,
  FakeRepository,
  mirrorContext,
  taskFile,
  taskPath,
  tasksByKey,
} from './backlog/testing';
import type { UsageContext } from './context';
import { Invalid, NotFound } from './errors';
import { taskLifecycle } from './lifecycle';
import { createProject } from './projects';
import { createTask, createTasks, setStatusFromSource, updateTask } from './tasks';
import {
  createMilestoneRow,
  createTaskRow,
  createWorld,
  randomProjectKey,
  scopeOf,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';
import { createUsageEventRow } from './testing/usage';
import { createUsageRecorder } from './usage';

const HOUR = 3_600_000;
const T0 = new Date('2026-12-14T09:00:00Z');
/** `hours` after T0. */
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const iso = (hours: number) => at(hours).toISOString();

let base: TestContext;
beforeAll(() => {
  base = testContext();
});
afterAll(async () => {
  await base?.close();
});

type Who = 'person' | 'agent' | 'git' | 'backlog' | 'system';
/** [hours after T0, status left, status set, who]. A null `left` is the task's creation. */
type Move = [hours: number, left: TaskStatus | null, set: TaskStatus, who: Who];

interface Place {
  id: string;
  workspaceId: string;
  key: string;
}

async function newProject(world: World): Promise<Place> {
  const key = randomProjectKey();
  const created = await createProject(base, world.ownerActor, { name: `Project ${key}`, key });
  return { id: created.id, workspaceId: world.workspaceId, key };
}

function actorOf(world: World, who: Who) {
  if (who === 'person') return { actorId: world.owner.id };
  if (who === 'agent') return { actorId: world.agent.id, onBehalfOfId: world.member.id };
  return { actorId: null, origin: who === 'system' ? ('app' as const) : who };
}

/**
 * A task with this history, stored the way core stores it: task.created leaves Todo out, a row of
 * a Backlog.md refresh names no status, and closed_at follows the status.
 */
async function taskWith(
  world: World,
  place: Place,
  moves: Move[],
  values: Partial<typeof schema.task.$inferInsert> = {},
): Promise<{ id: string; key: string }> {
  const [hours, , status] = moves.at(-1) as Move;
  const closed = status === 'done' || status === 'canceled';
  const row = await createTaskRow(base.db, place.id, {
    createdById: world.owner.id,
    createdAt: at(moves[0]?.[0] ?? 0),
    updatedAt: at(hours),
    status,
    closedAt: closed ? at(hours) : null,
    ...values,
  });
  await base.db.insert(schema.activity).values(
    moves.map(([when, left, set, who]) => {
      const title: StoredChange = { field: 'title', from: null, to: 'A title' };
      const change: StoredChange = { field: 'status', from: left, to: set };
      const silent = left === null && (set === 'todo' || who === 'backlog');
      return {
        workspaceId: place.workspaceId,
        projectId: place.id,
        taskId: row.id,
        type: left === null ? ('task.created' as const) : ('task.updated' as const),
        changes: silent ? [title] : [title, change],
        createdAt: at(when),
        ...actorOf(world, who),
      };
    }),
  );
  return { id: row.id, key: `${place.key}-${row.number}` };
}

/** Reads one task's life at `now` hours after T0, with the switch off unless ctx says otherwise. */
async function lifeOf(
  world: World,
  key: string,
  now = 100,
  ctx: UsageContext = base,
): Promise<TaskLifecycle> {
  const project = key.slice(0, key.lastIndexOf('-'));
  const page = await taskLifecycle({ ...ctx, now: () => at(now) }, world.ownerActor, { project, limit: 200 });
  const item = page.items.find((entry) => entry.key === key);
  if (!item) throw new Error(`${key} is not in the report`);
  return item;
}

const steps = (life: TaskLifecycle) => life.intervals.map(({ status, by }) => [status, by]);

describe('intervals worked out by hand', () => {
  let world: World;
  let place: Place;
  beforeAll(async () => {
    world = await createWorld(base.db);
    place = await newProject(world);
  });

  it('gives each status with its start, its end and who moved it, and adds the times up', async () => {
    const milestone = await createMilestoneRow(base.db, scopeOf(place), {
      name: 'Ledger',
      createdById: world.owner.id,
    });
    const task = await taskWith(
      world,
      place,
      [
        [0, null, 'todo', 'person'],
        [2, 'todo', 'in_progress', 'agent'],
        [7, 'in_progress', 'in_review', 'agent'],
        [8, 'in_review', 'in_progress', 'person'],
        [10, 'in_progress', 'in_review', 'agent'],
        [13, 'in_review', 'done', 'git'],
        [20, 'done', 'in_review', 'person'],
        [21, 'in_review', 'done', 'system'],
      ],
      { milestoneId: milestone.id, assigneeId: world.agent.id },
    );
    // Rows that change something else are no moves.
    await base.db.insert(schema.activity).values({
      workspaceId: place.workspaceId,
      projectId: place.id,
      taskId: task.id,
      type: 'task.updated',
      changes: [{ field: 'priority', from: 'none', to: 'high' }],
      actorId: world.owner.id,
      createdAt: at(5),
    });
    expect(await lifeOf(world, task.key)).toEqual({
      key: task.key,
      project: place.key,
      milestone: 'Ledger',
      status: 'done',
      outcome: 'done',
      assigneeKind: 'agent',
      imported: false,
      intervals: [
        { status: 'todo', from: iso(0), to: iso(2), by: 'person' },
        { status: 'in_progress', from: iso(2), to: iso(7), by: 'agent' },
        { status: 'in_review', from: iso(7), to: iso(8), by: 'agent' },
        { status: 'in_progress', from: iso(8), to: iso(10), by: 'person' },
        { status: 'in_review', from: iso(10), to: iso(13), by: 'agent' },
        { status: 'done', from: iso(13), to: iso(20), by: 'git' },
        { status: 'in_review', from: iso(20), to: iso(21), by: 'person' },
        { status: 'done', from: iso(21), to: null, by: 'system' },
      ],
      // Todo 2 h, In progress 5 + 2 h, In review 1 + 3 + 1 h, Done 7 h until it was reopened.
      msByStatus: { todo: 7_200_000, in_progress: 25_200_000, in_review: 18_000_000, done: 25_200_000 },
      // From the first hand-over (7 h) to Done (13 h), rework included, and from the person's (20 h)
      // to Done again (21 h).
      reviewWaitMs: 25_200_000,
      // In review to In progress, and Done to In review.
      sentBack: 2,
      stuck: false,
    });
  });

  it('adds up the waits of a task that was reviewed, reopened and reviewed again', async () => {
    const task = await taskWith(world, place, [
      [0, null, 'in_progress', 'agent'],
      [1, 'in_progress', 'in_review', 'agent'],
      [3, 'in_review', 'done', 'person'],
      [5, 'done', 'in_progress', 'person'],
      [6, 'in_progress', 'in_review', 'agent'],
      [10, 'in_review', 'done', 'git'],
    ]);
    const life = await lifeOf(world, task.key);
    expect(life.reviewWaitMs).toBe(6 * HOUR);
    expect(life.sentBack).toBe(1);
    // Created directly in a later status: the life starts there.
    expect(life.intervals[0]).toEqual({ status: 'in_progress', from: iso(0), to: iso(1), by: 'agent' });
  });

  it('starts the review wait at the first move to In review, whoever made it', async () => {
    for (const who of ['person', 'agent', 'git', 'backlog', 'system'] as const) {
      const task = await taskWith(world, place, [
        [0, null, 'in_progress', 'agent'],
        [1, 'in_progress', 'in_review', who],
        [4, 'in_review', 'done', 'person'],
      ]);
      expect((await lifeOf(world, task.key)).reviewWaitMs, who).toBe(3 * HOUR);
    }
    // A merge request opened it for review, and an agent handed it over again after rework.
    const reworked = await taskWith(world, place, [
      [0, null, 'in_progress', 'agent'],
      [1, 'in_progress', 'in_review', 'git'],
      [2, 'in_review', 'in_progress', 'person'],
      [5, 'in_progress', 'in_review', 'agent'],
      [6, 'in_review', 'done', 'git'],
    ]);
    expect((await lifeOf(world, reworked.key)).reviewWaitMs).toBe(5 * HOUR);
  });

  it('has no review wait before Done, without a review, or past a cancellation', async () => {
    const open = await taskWith(world, place, [
      [0, null, 'todo', 'person'],
      [1, 'todo', 'in_review', 'agent'],
    ]);
    const unreviewed = await taskWith(world, place, [
      [0, null, 'todo', 'person'],
      [2, 'todo', 'done', 'person'],
    ]);
    const canceled = await taskWith(world, place, [
      [0, null, 'todo', 'person'],
      [1, 'todo', 'in_review', 'agent'],
      [2, 'in_review', 'canceled', 'person'],
      [5, 'canceled', 'todo', 'person'],
      [9, 'todo', 'done', 'person'],
    ]);
    for (const { key } of [open, unreviewed, canceled]) {
      expect(await lifeOf(world, key), key).toMatchObject({ reviewWaitMs: null, sentBack: 0 });
    }
  });

  it('tells canceled tasks from done ones, and reports a task that never moved', async () => {
    const canceled = await taskWith(world, place, [
      [0, null, 'backlog', 'person'],
      [4, 'backlog', 'canceled', 'person'],
    ]);
    expect(await lifeOf(world, canceled.key)).toMatchObject({
      status: 'canceled',
      outcome: 'canceled',
      msByStatus: { backlog: 4 * HOUR },
    });
    const untouched = await taskWith(world, place, [[3, null, 'todo', 'agent']]);
    expect(await lifeOf(world, untouched.key)).toMatchObject({
      outcome: 'open',
      assigneeKind: null,
      milestone: null,
      intervals: [{ status: 'todo', from: iso(3), to: null, by: 'agent' }],
      msByStatus: {},
    });
  });

  it('includes archived tasks and leaves hidden ones out', async () => {
    const archived = await taskWith(
      world,
      place,
      [
        [0, null, 'todo', 'person'],
        [6, 'todo', 'done', 'person'],
      ],
      { archivedAt: at(50) },
    );
    expect(await lifeOf(world, archived.key)).toMatchObject({
      outcome: 'done',
      msByStatus: { todo: 6 * HOUR },
    });
    const hidden = await taskWith(world, place, [[0, null, 'todo', 'person']], { hiddenAt: at(1) });
    await expect(lifeOf(world, hidden.key)).rejects.toThrow('not in the report');
  });
});

describe('history that does not explain a status', () => {
  let world: World;
  let place: Place;
  beforeAll(async () => {
    world = await createWorld(base.db);
    place = await newProject(world);
  });

  it('ends an unexplained life in the status the task has, by the system', async () => {
    const closed = await taskWith(
      world,
      place,
      [
        [0, null, 'todo', 'person'],
        [2, 'todo', 'in_progress', 'agent'],
      ],
      { status: 'done', closedAt: at(5), updatedAt: at(30) },
    );
    expect((await lifeOf(world, closed.key)).intervals).toEqual([
      { status: 'todo', from: iso(0), to: iso(2), by: 'person' },
      { status: 'in_progress', from: iso(2), to: iso(5), by: 'agent' },
      { status: 'done', from: iso(5), to: null, by: 'system' },
    ]);
    // An open task has no closing time; its last update is the latest the change can have happened.
    const open = await taskWith(world, place, [[0, null, 'todo', 'person']], {
      status: 'in_progress',
      updatedAt: at(8),
    });
    expect((await lifeOf(world, open.key)).intervals).toEqual([
      { status: 'todo', from: iso(0), to: iso(8), by: 'person' },
      { status: 'in_progress', from: iso(8), to: null, by: 'system' },
    ]);
  });

  it('keeps the time with the status on record when a move left another one', async () => {
    const task = await taskWith(world, place, [
      [0, null, 'todo', 'person'],
      [4, 'in_progress', 'in_review', 'agent'],
    ]);
    // The first move says what the task left, and creation named no status: that is the better word.
    expect((await lifeOf(world, task.key)).intervals[0]).toMatchObject({ status: 'in_progress', to: iso(4) });
    const later = await taskWith(world, place, [
      [0, null, 'backlog', 'person'],
      [4, 'in_progress', 'in_review', 'agent'],
    ]);
    expect((await lifeOf(world, later.key)).intervals[0]).toMatchObject({ status: 'backlog', to: iso(4) });
  });

  it('starts a task without a task.created row when it was created', async () => {
    const row = await createTaskRow(base.db, place.id, {
      createdById: world.owner.id,
      createdAt: at(1),
      updatedAt: at(1),
      status: 'todo',
    });
    expect(await lifeOf(world, `${place.key}-${row.number}`)).toMatchObject({
      imported: false,
      intervals: [{ status: 'todo', from: iso(1), to: null, by: 'system' }],
    });
  });
});

describe('the rows core writes', () => {
  it('reads moves by people, agents and merges, and tasks created alone or in a batch', async () => {
    const world = await createWorld(base.db);
    const { key: project } = await newProject(world);
    const one = await createTask(base, world.memberActor, { project, title: 'One' });
    await updateTask(base, world.agentActor, { key: one.key, status: 'in_progress', priority: 'high' });
    await updateTask(base, world.agentActor, { key: one.key, title: 'One, renamed' });
    await updateTask(base, world.agentActor, { key: one.key, status: 'in_review' });
    await base.db.transaction((tx) =>
      setStatusFromSource(tx, base, {
        workspaceId: world.workspaceId,
        taskId: one.id,
        status: 'done',
        cause: {
          kind: 'pull_request',
          provider: 'github',
          number: 7,
          title: 'One',
          url: 'https://github.com/northwind/payments/pull/7',
          event: 'merged',
          by: null,
        },
      }),
    );
    await archiveTasks(base, world.ownerActor, { keys: [one.key] });
    const { tasks } = await createTasks(base, world.agentActor, {
      project,
      tasks: [{ title: 'Two' }, { title: 'Three', status: 'backlog' }],
    });

    const page = await taskLifecycle(base, world.ownerActor, { project });
    expect(page.items.map((life) => [life.key, life.outcome, steps(life)])).toEqual([
      [
        one.key,
        'done',
        [
          ['todo', 'person'],
          ['in_progress', 'agent'],
          ['in_review', 'agent'],
          ['done', 'git'],
        ],
      ],
      [tasks[0]?.key, 'open', [['todo', 'agent']]],
      [tasks[1]?.key, 'open', [['backlog', 'agent']]],
    ]);
    const [life] = page.items;
    // The times are the ones in activity: created with the task, closed with its last move.
    expect(life?.intervals[0]?.from).toBe(one.createdAt);
    expect(life?.intervals.map(({ to }) => to)).toEqual([
      life?.intervals[1]?.from,
      life?.intervals[2]?.from,
      life?.intervals[3]?.from,
      null,
    ]);
    expect(life?.reviewWaitMs).toBe(life?.msByStatus.in_review);
  });

  it('starts an imported task at the import, and a task a later refresh brings at that refresh', async () => {
    const world = await createWorld(base.db);
    const repo = new FakeRepository(`reddevs/life-${crypto.randomUUID().slice(0, 8)}`, {
      'backlog/config.yml': configFile(),
      [taskPath('backlog', 'back-1', 'Moves')]: taskFile({ id: 'BACK-1', title: 'Moves' }),
      [taskPath('backlog', 'back-2', 'Stays')]: taskFile({ id: 'BACK-2', title: 'Stays', status: 'Done' }),
    });
    const ctx = mirrorContext(base, new FakeProvider([repo]));
    const mappings = {
      status: [
        { from: 'To Do', to: 'todo' as const, how: 'name' as const },
        { from: 'In Progress', to: 'in_progress' as const, how: 'name' as const },
        { from: 'Done', to: 'done' as const, how: 'name' as const },
      ],
      priority: [],
      assignee: [],
    };
    const { key, project, sourceId } = await createMirror(ctx, world, repo, { mappings });
    repo
      .set(
        taskPath('backlog', 'back-1', 'Moves'),
        taskFile({ id: 'BACK-1', title: 'Moves', status: 'In Progress' }),
      )
      .set(
        taskPath('backlog', 'back-3', 'Later'),
        taskFile({ id: 'BACK-3', title: 'Later', status: 'In Progress' }),
      )
      .commit();
    await refreshBacklogSource(ctx, sourceId, 'webhook');

    const activity = await base.db
      .select()
      .from(schema.activity)
      .where(eq(schema.activity.projectId, project.id));
    const importedAt = activity
      .find((row) => row.type === 'project.backlog_imported')
      ?.createdAt.toISOString();
    const refreshedAt = activity.find((row) => row.type === 'task.created')?.createdAt.toISOString();
    // The files say October; Zamu knows nothing of the time before it read them.
    const rows = await tasksByKey(base.db, project.id, key);
    expect(rows.get(`${key}-1`)?.createdAt.toISOString()).toBe('2026-10-01T10:00:00.000Z');

    const page = await taskLifecycle(base, world.ownerActor, { project: key });
    const lives = new Map(page.items.map((life) => [life.key, life]));
    expect(lives.get(`${key}-1`)).toMatchObject({
      imported: true,
      intervals: [
        { status: 'todo', from: importedAt, to: refreshedAt, by: 'backlog' },
        { status: 'in_progress', from: refreshedAt, to: null, by: 'backlog' },
      ],
    });
    expect(lives.get(`${key}-2`)).toMatchObject({
      imported: true,
      outcome: 'done',
      intervals: [{ status: 'done', from: importedAt, to: null, by: 'backlog' }],
      reviewWaitMs: null,
    });
    // Its task.created row names no status, so the one the task has now is where it started.
    expect(lives.get(`${key}-3`)).toMatchObject({
      imported: false,
      intervals: [{ status: 'in_progress', from: refreshedAt, to: null, by: 'backlog' }],
    });
    // The window reads the import, not the date in the file.
    const before = await taskLifecycle(base, world.ownerActor, {
      project: key,
      since: '2026-09-01T00:00:00Z',
      until: '2026-10-02T00:00:00Z',
    });
    expect(before.items).toEqual([]);
  });
});

describe('stuck', () => {
  /** `count` tasks that stayed In progress for 1, 2, 3 ... hours. */
  async function finished(world: World, place: Place, count: number) {
    for (let hours = 1; hours <= count; hours++) {
      await taskWith(world, place, [
        [0, null, 'in_progress', 'agent'],
        [hours, 'in_progress', 'done', 'person'],
      ]);
    }
  }

  it('marks an open task past the 90th percentile of its status in its own project', async () => {
    const world = await createWorld(base.db);
    const place = await newProject(world);
    // 1 to 10 hours: the 90th percentile lies a tenth of the way from 9 to 10, at 9.1 hours.
    await finished(world, place, 10);
    const task = await taskWith(world, place, [[20, null, 'in_progress', 'agent']]);
    expect((await lifeOf(world, task.key, 29.05)).stuck).toBe(false);
    expect((await lifeOf(world, task.key, 29.15)).stuck).toBe(true);
    // Another status has its own limit, and Todo has no finished intervals here.
    const todo = await taskWith(world, place, [[20, null, 'todo', 'agent']]);
    expect((await lifeOf(world, todo.key, 1_000)).stuck).toBe(false);
    // A task that closed is not stuck, and nobody works on an archived one.
    const done = await taskWith(world, place, [[20, null, 'done', 'agent']]);
    expect((await lifeOf(world, done.key, 1_000)).stuck).toBe(false);
    const archived = await taskWith(world, place, [[20, null, 'in_progress', 'agent']], {
      archivedAt: at(21),
    });
    expect((await lifeOf(world, archived.key, 1_000)).stuck).toBe(false);
  });

  it('marks nothing with fewer than 10 finished intervals, whatever other projects have', async () => {
    const world = await createWorld(base.db);
    await finished(world, await newProject(world), 10);
    const place = await newProject(world);
    await finished(world, place, 9);
    const task = await taskWith(world, place, [[20, null, 'in_progress', 'agent']]);
    expect((await lifeOf(world, task.key, 1_000)).stuck).toBe(false);
  });
});

describe('usage of an In progress interval', () => {
  let world: World;
  let place: Place;
  let task: { id: string; key: string };
  const on = () => ({ ...base, usage: createUsageRecorder(base.db, { enabled: true }) });

  beforeAll(async () => {
    world = await createWorld(base.db);
    place = await newProject(world);
    task = await taskWith(world, place, [
      [0, null, 'todo', 'person'],
      [2, 'todo', 'in_progress', 'agent'],
      [5, 'in_progress', 'in_review', 'agent'],
      [6, 'in_review', 'in_progress', 'person'],
    ]);
    const event = (hours: number, values: Partial<typeof schema.usageEvent.$inferInsert> = {}) =>
      createUsageEventRow(base.db, {
        workspaceId: world.workspaceId,
        taskKey: task.key,
        occurredAt: at(hours),
        ...values,
      });
    await event(1.9); // Todo
    await event(2, { machine: 'kaggia', branch: 'feat/m10' }); // the first moment counts
    await event(3, { machine: 'kaggia', branch: 'feat/m10', code: 'OPEN_ITEMS', status: 409 });
    await event(4, { machine: 'laptop', branch: 'feat/m10', code: 'OPEN_ITEMS', status: 409 });
    await event(4.5, { code: 'TASK_CHANGED', status: 409 });
    await event(5); // In review already
    await event(7, { machine: 'muliro' });
    // The CLI's own report of the refusal, a page view, and another task: not counted.
    await event(3, { kind: 'cli', name: 'tasks update', code: 'OPEN_ITEMS', machine: 'other' });
    await event(3, { kind: 'view', name: '/w/$workspace/p/$projectKey/$taskKey' });
    await event(3, { taskKey: `${place.key}-999` });
    const other = await createWorld(base.db);
    await event(3, { workspaceId: other.workspaceId });
  });

  it('counts API calls, refusals by code, machines and branches while the server records usage', async () => {
    const life = await lifeOf(world, task.key, 100, on());
    expect(life.intervals.map((interval) => interval.usage)).toEqual([
      undefined,
      {
        apiCalls: 4,
        refusals: { OPEN_ITEMS: 2, TASK_CHANGED: 1 },
        machines: ['kaggia', 'laptop'],
        branches: ['feat/m10'],
      },
      undefined,
      { apiCalls: 1, refusals: {}, machines: ['muliro'], branches: [] },
    ]);
  });

  it('answers without the counts when it does not, though events are still stored', async () => {
    const life = await lifeOf(world, task.key);
    expect(life.intervals).toHaveLength(4);
    for (const interval of life.intervals) expect(interval).not.toHaveProperty('usage');
    const { usage: _on, ...rest } = (await lifeOf(world, task.key, 100, on())).intervals[1] ?? {};
    expect(life.intervals[1]).toEqual(rest);
  });

  it('gives an interval nothing was recorded in zero calls', async () => {
    const quiet = await taskWith(world, place, [[0, null, 'in_progress', 'agent']]);
    expect((await lifeOf(world, quiet.key, 100, on())).intervals[0]?.usage).toEqual({
      apiCalls: 0,
      refusals: {},
      machines: [],
      branches: [],
    });
  });
});

describe('filters and pages', () => {
  let world: World;
  let actor: Actor;
  let a: Place;
  let b: Place;
  const keys: Record<string, string> = {};
  const now = () => ({ ...base, now: () => at(100) });
  const read = async (input: Parameters<typeof taskLifecycle>[2]) =>
    (await taskLifecycle(now(), actor, input)).items.map((life) => life.key);

  beforeAll(async () => {
    world = await createWorld(base.db);
    actor = world.ownerActor;
    a = await newProject(world);
    b = await newProject(world);
    const inA = await createMilestoneRow(base.db, scopeOf(a), {
      name: 'Launch',
      createdById: world.owner.id,
    });
    const inB = await createMilestoneRow(base.db, scopeOf(b), {
      name: 'launch',
      createdById: world.owner.id,
    });
    keys.milestoneA = inA.id;
    const add = async (name: string, place: Place, moves: Move[], values = {}) => {
      keys[name] = (await taskWith(world, place, moves, values)).key;
    };
    await add('open', a, [[0, null, 'todo', 'person']], { milestoneId: inA.id });
    await add('closed', a, [
      [0, null, 'todo', 'person'],
      [10, 'todo', 'done', 'person'],
    ]);
    // Rests in Canceled since 40 h, closed since 10 h.
    await add(
      'recanceled',
      a,
      [
        [0, null, 'todo', 'person'],
        [10, 'todo', 'done', 'person'],
        [40, 'done', 'canceled', 'person'],
      ],
      { closedAt: at(10) },
    );
    await add('late', b, [[60, null, 'todo', 'person']], { milestoneId: inB.id });
  });

  it('takes tasks whose life overlaps the window: started before until, open or closed since', async () => {
    const all = [keys.open, keys.closed, keys.recanceled, keys.late];
    expect(await read({})).toEqual(all);
    expect(await read({ since: iso(10) })).toEqual(all);
    expect(await read({ since: iso(10.5) })).toEqual([keys.open, keys.recanceled, keys.late]);
    expect(await read({ since: iso(41) })).toEqual([keys.open, keys.late]);
    // since is included, until is not.
    expect(await read({ since: iso(0), until: iso(60) })).toEqual([keys.open, keys.closed, keys.recanceled]);
    expect(await read({ since: iso(0), until: iso(60.5) })).toEqual(all);
  });

  it('covers the last 90 days by default, and says which window it used', async () => {
    const page = await taskLifecycle(now(), actor);
    expect(page.until).toBe(iso(100));
    expect(page.since).toBe(iso(100 - 90 * 24));
    const later = { ...base, now: () => at(100 + 90 * 24) };
    expect((await taskLifecycle(later, actor)).items.map((life) => life.key)).toEqual([keys.open, keys.late]);
    // The whole life is reported, not only the part in the window.
    const [life] = (await taskLifecycle(now(), actor, { since: iso(9), project: a.key })).items;
    expect(life?.intervals[0]?.from).toBe(iso(0));
  });

  it('filters by project and by milestone, by name in any case or by id', async () => {
    expect(await read({ project: b.key })).toEqual([keys.late]);
    expect(await read({ milestone: 'LAUNCH' })).toEqual([keys.open, keys.late]);
    expect(await read({ milestone: 'launch', project: a.key })).toEqual([keys.open]);
    expect(await read({ milestone: keys.milestoneA })).toEqual([keys.open]);
    await expect(read({ milestone: 'No such' })).rejects.toThrow(NotFound);
    await expect(read({ project: 'NOPE' })).rejects.toThrow(NotFound);
    await expect(read({ milestone: keys.milestoneA, project: b.key })).rejects.toThrow(NotFound);
  });

  it('pages through every task once, in the order they entered', async () => {
    const seen: string[] = [];
    let cursor: string | undefined;
    let pages = 0;
    do {
      const page = await taskLifecycle(now(), actor, { limit: 3, cursor });
      seen.push(...page.items.map((life) => life.key));
      cursor = page.nextCursor ?? undefined;
      pages += 1;
    } while (cursor);
    expect(pages).toBe(2);
    expect(seen).toEqual([keys.open, keys.closed, keys.recanceled, keys.late]);
    await expect(read({ cursor: 'not a cursor' })).rejects.toThrow(Invalid);
    await expect(read({ limit: 201 })).rejects.toThrow(Invalid);
  });
});
