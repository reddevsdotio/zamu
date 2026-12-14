// M10 through the task services: the `text` search (title, key and description, in one project or
// every readable one) and createTasks: refs, names, defaults, history and notifications like single
// creates, and refusals that name the entry and leave nothing behind.
import type { CreateTasksBatchInput } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { and, asc, eq, inArray } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { z } from 'zod';
import { listTaskActivity } from './activity';
import { type CoreError, Forbidden, Invalid, NotFound, TaskMirrored, WaveLocked } from './errors';
import { createMilestone, getMilestone } from './milestones';
import { createProject, updateProject } from './projects';
import { NotSameProject, SubtaskDepth } from './relations';
import { createTask, createTasks, getTask, listTasks } from './tasks';
import { createMirroredProject } from './testing/backlog';
import {
  createUser,
  createWorld,
  keyActor,
  projectRow,
  randomProjectKey,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';
import { createWave, putTasksInWave } from './waves';

type Entry = z.input<typeof CreateTasksBatchInput>['tasks'][number];

/** Runs `promise`, expecting it to reject with `type`, and returns the error. */
async function rejection<T extends Error>(
  promise: Promise<unknown>,
  type: abstract new (...args: never[]) => T,
): Promise<T> {
  const error = await promise.then(
    () => null,
    (caught: unknown) => caught,
  );
  expect(error).toBeInstanceOf(type);
  return error as T;
}

let ctx: TestContext;
let world: World;

beforeAll(async () => {
  ctx = testContext();
  world = await createWorld(ctx.db);
});
afterAll(async () => {
  await ctx?.close();
});

const newProject = async (name = 'Payments', of: World = world) =>
  (await createProject(ctx, of.ownerActor, { name, key: randomProjectKey() })).key;

describe('listTasks text', () => {
  const find = async (text: string, project?: string, actor = world.memberActor) =>
    (await listTasks(ctx, actor, { text, project })).items.map((item) => item.title).sort();

  it('matches the title, the description and the key, in one project or all of them', async () => {
    const a = await newProject();
    const b = await newProject('Ledger');
    const word = `zx${crypto.randomUUID().slice(0, 8)}`;
    await createTask(ctx, world.memberActor, {
      project: a,
      title: 'Only described',
      description: `A ${word}.`,
    });
    await createTask(ctx, world.memberActor, { project: a, title: `Titled ${word.toUpperCase()}` });
    await createTask(ctx, world.memberActor, { project: a, title: 'Neither' });
    await createTask(ctx, world.memberActor, { project: b, title: 'Elsewhere', description: word });

    expect(await find(word)).toEqual(['Elsewhere', 'Only described', `Titled ${word.toUpperCase()}`]);
    expect(await find(word, a)).toEqual(['Only described', `Titled ${word.toUpperCase()}`]);
    expect(await find(`${a}-3`)).toEqual(['Neither']);
    expect(await find(`${a.toLowerCase()}-3`, a)).toEqual(['Neither']);
    // The palette's `q` still reads names only.
    expect((await listTasks(ctx, world.memberActor, { q: word })).items).toHaveLength(1);
    // Combines with the other filters.
    const open = await listTasks(ctx, world.memberActor, { text: word, status: ['done'] });
    expect(open.items).toEqual([]);
  });

  it('takes % _ and \\ as characters', async () => {
    const project = await newProject();
    const add = (title: string, description: string) =>
      createTask(ctx, world.memberActor, { project, title, description });
    await add('Percent', 'Refund 100% of it');
    await add('Plain', 'Refund 1000 of it');
    await add('Underscore', 'Rename ledger_entry');
    await add('Dash', 'Rename ledger-entry');
    await add('Backslash', 'Use C:\\ledger');
    expect(await find('100%', project)).toEqual(['Percent']);
    expect(await find('ledger_entry', project)).toEqual(['Underscore']);
    expect(await find('C:\\led', project)).toEqual(['Backslash']);
  });

  it("returns only the key's projects, and nothing of another workspace", async () => {
    const word = `zx${crypto.randomUUID().slice(0, 8)}`;
    const a = await newProject();
    const b = await newProject();
    const other = await createWorld(ctx.db, 'Globex');
    const theirs = await newProject('Theirs', other);
    for (const project of [a, b]) {
      await createTask(ctx, world.memberActor, { project, title: `In ${project}`, description: word });
    }
    await createTask(ctx, other.memberActor, { project: theirs, title: 'Secret', description: word });
    expect(await find(word)).toEqual([`In ${a}`, `In ${b}`].sort());
    const { id } = await projectRow(ctx.db, world.workspaceId, a);
    expect(await find(word, undefined, keyActor(world, { projects: [id], access: 'read' }))).toEqual([
      `In ${a}`,
    ]);
    await rejection(listTasks(ctx, world.memberActor, { text: word, project: theirs }), NotFound);
  });
});

describe('createTasks', () => {
  const create = (project: string, tasks: Entry[], actor = world.memberActor) =>
    createTasks(ctx, actor, { project, tasks });

  /** What a refused batch must leave as it was. */
  async function rowsOf(key: string) {
    const row = await projectRow(ctx.db, world.workspaceId, key);
    const { task, activity, label, notification } = schema;
    const tasks = await ctx.db.select({ id: task.id }).from(task).where(eq(task.projectId, row.id));
    const history = await ctx.db
      .select({ id: activity.id })
      .from(activity)
      .where(eq(activity.projectId, row.id));
    const labels = await ctx.db.select({ id: label.id }).from(label).where(eq(label.projectId, row.id));
    const notices = await ctx.db
      .select({ id: notification.id })
      .from(notification)
      .where(eq(notification.workspaceId, world.workspaceId));
    return {
      tasks: tasks.length,
      activity: history.length,
      labels: labels.length,
      notifications: notices.length,
      next: row.nextTaskNumber,
    };
  }

  /** The batch is refused with `type`, its issues at `paths`, and nothing is written. */
  async function refused<T extends CoreError>(
    project: string,
    tasks: Entry[],
    type: abstract new (...args: never[]) => T,
    paths: string[],
    actor = world.memberActor,
  ): Promise<T> {
    const before = await rowsOf(project);
    const error = await rejection(create(project, tasks, actor), type);
    expect(error.issues?.map((issue) => issue.path)).toEqual(paths);
    expect(error.message.startsWith(`${paths[0]}: `), error.message).toBe(true);
    expect(await rowsOf(project)).toEqual(before);
    return error;
  }

  async function milestoneWithWaves(project: string, name = 'Payouts v2') {
    const milestone = await createMilestone(ctx, world.ownerActor, { project, name });
    const w1 = await createWave(ctx, world.ownerActor, { milestone: milestone.id, name: 'Ledger' });
    const w2 = await createWave(ctx, world.ownerActor, { milestone: milestone.id, name: 'Screens' });
    return { milestone, w1, w2 };
  }

  it('creates a plan: refs for parents and blockers, later ones too, milestone and wave by name', async () => {
    const project = await newProject();
    const old = await createTask(ctx, world.memberActor, { project, title: 'Already here' });
    const { milestone, w1, w2 } = await milestoneWithWaves(project);
    const result = await create(project, [
      { ref: 'ui', title: 'Screen', parent: 'epic', blockedBy: ['api', old.key.toLowerCase(), old.key] },
      { ref: 'api', title: 'API', parent: 'epic', milestone: 'payouts V2', wave: 'W1', priority: 'high' },
      { ref: 'epic', title: 'Payouts', milestone: milestone.id, wave: 'screens', assignee: world.agent.id },
      {
        title: 'By id',
        wave: w1.id,
        criteria: ['Balances'],
        doneItems: ['Docs'],
        labels: ['ledger'],
        assignee: null,
        parent: old.key,
      },
      { title: 'By number', milestone: 'Payouts v2', wave: 2 },
    ]);
    const key = (n: number) => `${project}-${n}`;
    // File order, though the parent was created first.
    expect(result).toEqual({
      tasks: [
        { ref: 'ui', key: key(2), title: 'Screen' },
        { ref: 'api', key: key(3), title: 'API' },
        { ref: 'epic', key: key(4), title: 'Payouts' },
        { ref: null, key: key(5), title: 'By id' },
        { ref: null, key: key(6), title: 'By number' },
      ],
    });
    const get = (n: number) => getTask(ctx, world.memberActor, { key: key(n) });
    const [ui, api, epic, byId, byNumber] = await Promise.all([2, 3, 4, 5, 6].map(get));
    expect(ui).toMatchObject({
      parent: { key: key(4) },
      status: 'todo',
      priority: 'none',
      milestone: null,
    });
    expect(ui?.blockedBy?.map((b) => b?.key)).toEqual([old.key, key(3)]);
    expect(api).toMatchObject({ milestone: { id: milestone.id }, wave: { id: w1.id }, priority: 'high' });
    expect(api?.blocks?.map((b) => b?.key)).toEqual([key(2)]);
    expect(epic).toMatchObject({ wave: { id: w2.id }, assignee: { id: world.agent.id } });
    expect(epic?.subtasks?.map((s) => s.key)).toEqual([key(2), key(3)]);
    // A subtask without an assignee gets its parent's, as on a single create; null stays unassigned.
    expect([ui?.assignee?.id, api?.assignee?.id]).toEqual([world.agent.id, world.agent.id]);
    expect(byId).toMatchObject({
      assignee: null,
      milestone: { id: milestone.id },
      wave: { id: w1.id },
      parent: { key: old.key },
      labels: [{ name: 'ledger' }],
      criteria: [{ text: 'Balances', state: 'open' }],
      doneItems: [{ text: 'Docs', state: 'open' }],
    });
    expect(byNumber?.wave?.id).toBe(w2.id);
    // The board shows a status in file order, on top of what was there.
    const board = await listTasks(ctx, world.memberActor, { project, sort: 'manual' });
    expect(board.items.map((item) => item.title)).toEqual([
      'Screen',
      'API',
      'Payouts',
      'By id',
      'By number',
      'Already here',
    ]);
    expect((await createTask(ctx, world.memberActor, { project, title: 'Next' })).key).toBe(key(7));
  });

  it('writes each task, its history and its notifications as single creates do', async () => {
    const single = await newProject();
    const batch = await newProject();
    for (const project of [single, batch]) {
      await updateProject(ctx, world.ownerActor, { project, defaultDoneItems: ['Tests pass'] });
      await createMilestone(ctx, world.ownerActor, { project, name: 'Payouts' });
    }
    const milestoneOf = async (key: string) => {
      const row = await projectRow(ctx.db, world.workspaceId, key);
      const [found] = await ctx.db
        .select()
        .from(schema.milestone)
        .where(eq(schema.milestone.projectId, row.id));
      return found as typeof schema.milestone.$inferSelect;
    };
    const common = [
      {
        title: 'Parent',
        description: 'Why',
        assignee: world.owner.id,
        priority: 'urgent',
        labels: ['api', 'API', 'web'],
        criteria: ['One', 'Two'],
        doneItems: ['Docs'],
        dueDate: '2026-12-01',
        plan: 'Steps',
        checkAgain: { on: '2026-12-02', reason: 'Bank' },
      },
      { title: 'Reviewed', status: 'in_review', skipDefaultDoneItems: true },
      { title: 'Closed', status: 'done', checkAgain: { on: '2026-12-02', reason: 'Dropped' } },
    ] as const satisfies Entry[];
    const { agentActor } = world;
    // One by one, parent first.
    const parent = await createTask(ctx, agentActor, {
      ...common[0],
      project: single,
      milestone: (await milestoneOf(single)).id,
    });
    await createTask(ctx, agentActor, {
      ...common[1],
      project: single,
      parent: parent.key,
      blockedBy: [parent.key],
    });
    await createTask(ctx, agentActor, { ...common[2], project: single });
    await create(
      batch,
      [
        { ...common[0], ref: 'p', milestone: 'Payouts' },
        { ...common[1], parent: 'p', blockedBy: ['p'] },
        common[2],
      ],
      agentActor,
    );

    /** Tasks, activity and notifications of a project without ids, keys and times. */
    const written = async (key: string) => {
      const row = await projectRow(ctx.db, world.workspaceId, key);
      const ids = new Map<string, string>();
      const { items } = await listTasks(ctx, world.memberActor, { project: key, sort: 'created' });
      const tasks = [];
      for (const item of items.sort((a, b) => (a.key < b.key ? -1 : 1))) {
        const task = await getTask(ctx, world.memberActor, { key: item.key });
        const { items: history } = await listTaskActivity(ctx, world.memberActor, { key: item.key });
        ids.set(task.id, item.key);
        tasks.push({ task, history });
      }
      const notices = await ctx.db
        .select({
          task: schema.notification.taskId,
          recipient: schema.notification.recipientId,
          kind: schema.notification.kind,
          statusTo: schema.notification.statusTo,
          actor: schema.notification.actorId,
          onBehalfOf: schema.notification.onBehalfOfId,
        })
        .from(schema.notification)
        .where(inArray(schema.notification.taskId, [...ids.keys()]));
      const ranks = await ctx.db
        .select({ number: schema.task.number, closedAt: schema.task.closedAt })
        .from(schema.task)
        .where(eq(schema.task.projectId, row.id))
        .orderBy(asc(schema.task.number));
      const text = JSON.stringify(
        {
          tasks,
          notices: notices
            .map((notice) => ({ ...notice, task: ids.get(notice.task) }))
            .sort((a, b) => (JSON.stringify(a) < JSON.stringify(b) ? -1 : 1)),
          closed: ranks.map((rank) => rank.closedAt !== null),
        },
        (name, value) =>
          ['id', 'createdAt', 'updatedAt', 'closedAt', 'at'].includes(name) ? undefined : value,
      );
      return JSON.parse(text.replaceAll(key, 'KEY'));
    };
    const one = await written(single);
    expect(one.tasks).toHaveLength(3);
    expect(one.notices.length).toBeGreaterThan(1);
    expect(await written(batch)).toEqual(one);
    // In review started the milestone of neither task: only Parent has one, in Backlog.
    expect((await milestoneOf(batch)).status).toBe((await milestoneOf(single)).status);
  });

  it('starts a Planned milestone when a task of the batch starts in it', async () => {
    const project = await newProject();
    const milestone = await createMilestone(ctx, world.ownerActor, { project, name: 'Payouts' });
    await create(project, [{ title: 'Started', status: 'in_progress', milestone: 'Payouts' }]);
    expect((await getMilestone(ctx, world.memberActor, { id: milestone.id })).status).toBe('active');
  });

  it('creates nothing when one entry is wrong, and names the entry and the field', async () => {
    const project = await newProject();
    const other = await newProject('Other');
    const theirs = await createTask(ctx, world.memberActor, { project: other, title: 'Theirs' });
    const top = await createTask(ctx, world.memberActor, { project, title: 'Top' });
    const sub = await createTask(ctx, world.memberActor, { project, title: 'Sub', parent: top.key });
    const { w1 } = await milestoneWithWaves(project);
    const later = await createMilestone(ctx, world.ownerActor, { project, name: 'Later' });
    const stranger = await createUser(ctx.db, { name: 'Stranger' });
    const good: Entry = {
      ref: 'good',
      title: 'Good',
      labels: ['made by the batch'],
      assignee: world.owner.id,
    };

    const cases: [Entry, string, abstract new (...args: never[]) => CoreError, RegExp][] = [
      [{ title: 'x', parent: 'nope' }, 'parent', Invalid, /ref nope/],
      [{ title: 'x', parent: `${project}-999` }, 'parent', Invalid, /not found/],
      [{ title: 'x', parent: theirs.key }, 'parent', NotSameProject, /must be in/],
      [{ title: 'x', parent: sub.key }, 'parent', SubtaskDepth, /one level deep/],
      [{ title: 'x', blockedBy: ['good', `${project}-999`] }, 'blockedBy', Invalid, /not found/],
      [{ title: 'x', milestone: 'Nope' }, 'milestone', Invalid, /which has Payouts v2, Later/],
      [
        { title: 'x', milestone: 'Payouts v2', wave: 7 },
        'wave',
        Invalid,
        /which has W1 · Ledger, W2 · Screens/,
      ],
      [{ title: 'x', milestone: null, wave: 1 }, 'wave', Invalid, /Name the milestone/],
      [{ title: 'x', wave: crypto.randomUUID() }, 'wave', Invalid, /not in project/],
      [{ title: 'x', milestone: later.id, wave: w1.id }, 'wave', Invalid, /another milestone/],
      [{ title: 'x', milestone: crypto.randomUUID() }, 'milestone', Invalid, /not in project/],
      [{ title: 'x', assignee: stranger.id }, 'assignee', Invalid, /not a member/],
      [{ title: 'x', cycle: 4 }, 'cycle', Invalid, /cycle/i],
    ];
    for (const [entry, field, type, message] of cases) {
      const error = await refused(project, [good, { title: 'Also good' }, entry], type, [
        `tasks[2].${field}`,
      ]);
      expect(error.message).toMatch(message);
    }
    // What one entry may hold is the contract's to say.
    const before = await rowsOf(project);
    const error = await rejection(create(project, [good, { title: '  ' }]), Invalid);
    expect(error.issues?.map((issue) => issue.path)).toEqual(['tasks[1].title']);
    expect(await rowsOf(project)).toEqual(before);
  });

  it('reports faults between the entries together', async () => {
    const project = await newProject();
    const error = await refused(
      project,
      [
        { ref: 'a', title: 'A', blockedBy: ['b'] },
        { ref: 'b', title: 'B', blockedBy: ['c'] },
        { ref: 'c', title: 'C', blockedBy: ['a'] },
        { ref: 'a', title: 'A again' },
        { ref: 'self', title: 'Self', blockedBy: ['self'], parent: 'self' },
        { ref: `${project}-1`, title: 'Looks like a key' },
        { title: 'Deep', parent: 'mid' },
        { ref: 'mid', title: 'Mid', parent: 'b' },
      ],
      Invalid,
      [
        'tasks[3].ref',
        'tasks[4].parent',
        'tasks[4].blockedBy',
        'tasks[5].ref',
        'tasks[6].parent',
        'tasks[0].blockedBy',
      ],
    );
    expect(error.message).toContain('(and 5 more)');
    expect(error.issues?.at(-1)?.message).toBe('These tasks wait on each other: a → b → c → a');
  });

  it('refuses an agent starting a task in a locked wave and lets a person', async () => {
    const project = await newProject();
    const { milestone, w1 } = await milestoneWithWaves(project);
    const open = await createTask(ctx, world.memberActor, { project, title: 'Open in W1' });
    await putTasksInWave(ctx, world.ownerActor, { milestone: milestone.id, wave: w1.id, keys: [open.key] });
    const tasks: Entry[] = [
      { title: 'Todo in the locked wave', milestone: 'Payouts v2', wave: 2, status: 'todo' },
      { title: 'Started', milestone: 'Payouts v2', wave: 2, status: 'in_progress' },
    ];
    const error = await refused(project, tasks, WaveLocked, ['tasks[1].status'], world.agentActor);
    expect(error.waveLock).toEqual({
      task: `${project}-3`,
      wave: { number: 2, name: 'Screens' },
      waitsFor: { number: 1, name: 'Ledger' },
    });
    // Planning into a locked wave is fine, and so is starting in an open one.
    const planned = await create(
      project,
      [tasks[0] as Entry, { title: 'Now', milestone: 'Payouts v2', wave: 1, status: 'in_progress' }],
      world.agentActor,
    );
    expect(planned.tasks).toHaveLength(2);
    expect((await create(project, tasks)).tasks).toHaveLength(2);
  });

  it('creates finished tasks with open items for agents, as single creates do', async () => {
    const project = await newProject();
    const finished = { title: 'Imported', status: 'done' as const, criteria: ['Still open'] };
    const single = await createTask(ctx, world.agentActor, { project, ...finished });
    expect(single.status).toBe('done');
    const { tasks } = await create(project, [finished], world.agentActor);
    expect((await getTask(ctx, world.memberActor, { key: tasks[0]?.key as string })).status).toBe('done');
  });

  it('refuses a project that mirrors Backlog.md with TASK_MIRRORED', async () => {
    const { key } = (await createMirroredProject(ctx.db, world)).project;
    const before = await rowsOf(key);
    const error = await rejection(create(key, [{ title: "Bank's answer" }]), TaskMirrored);
    expect(error.code).toBe('TASK_MIRRORED');
    expect(error.extensions.hint).toContain('backlog task create');
    expect(await rowsOf(key)).toEqual(before);
  });

  it('needs write access to the project', async () => {
    const project = await newProject();
    const { id } = await projectRow(ctx.db, world.workspaceId, project);
    const tasks: Entry[] = [{ title: 'No' }];
    const before = await rowsOf(project);
    await rejection(create(project, tasks, keyActor(world, { projects: 'all', access: 'read' })), Forbidden);
    await rejection(
      create(project, tasks, keyActor(world, { projects: [crypto.randomUUID()], access: 'write' })),
      Forbidden,
    );
    const other = await createWorld(ctx.db, 'Globex');
    await rejection(create(project, tasks, other.memberActor), NotFound);
    expect(await rowsOf(project)).toEqual(before);
    expect(
      (await create(project, tasks, keyActor(world, { projects: [id], access: 'write' }))).tasks,
    ).toHaveLength(1);
  });

  it('creates a full batch of 100, and refuses 101', async () => {
    const project = await newProject();
    await milestoneWithWaves(project);
    const tasks: Entry[] = Array.from({ length: 100 }, (_, n) => ({
      ref: `t${n}`,
      title: `Task ${n}`,
      description: 'What and why',
      milestone: 'Payouts v2',
      wave: 1,
      labels: ['plan', `area-${n % 10}`],
      criteria: ['One', 'Two', 'Three'],
      ...(n % 10 === 0 ? {} : { parent: `t${n - (n % 10)}` }),
      ...(n < 99 ? { blockedBy: [`t${n + 1}`] } : {}),
    }));
    const started = performance.now();
    const result = await create(project, tasks, world.agentActor);
    const ms = performance.now() - started;
    expect(result.tasks.map((task) => task.key)).toEqual(tasks.map((_, n) => `${project}-${n + 1}`));
    expect(ms).toBeLessThan(10_000);
    const row = await projectRow(ctx.db, world.workspaceId, project);
    const history = await ctx.db
      .select({ type: schema.activity.type })
      .from(schema.activity)
      .where(and(eq(schema.activity.projectId, row.id), eq(schema.activity.type, 'task.created')));
    expect(history).toHaveLength(100);
    await rejection(create(project, [...tasks, { title: 'One too many' }]), Invalid);
  }, 30_000);

  it('never deadlocks with a wave write on the tasks it names', async () => {
    const project = await newProject();
    const { milestone, w1, w2 } = await milestoneWithWaves(project);
    const { tasks } = await create(
      project,
      Array.from({ length: 10 }, (_, n) => ({ title: `Task ${n}` })),
    );
    const keys = tasks.map((task) => task.key);
    for (let round = 0; round < 8; round++) {
      await Promise.all([
        create(
          project,
          keys.map((key) => ({ title: 'Sub', parent: key, milestone: 'Payouts v2', wave: 1 })),
        ),
        putTasksInWave(ctx, world.ownerActor, {
          milestone: milestone.id,
          wave: round % 2 === 0 ? w1.id : w2.id,
          keys,
        }),
      ]);
    }
    expect((await getTask(ctx, world.memberActor, { key: keys[0] as string })).subtasks).toHaveLength(8);
  }, 30_000);

  it('gives each of two batches at once its own run of keys', async () => {
    const project = await newProject();
    const tasks: Entry[] = Array.from({ length: 10 }, (_, n) => ({ title: `Task ${n}` }));
    const [a, b, single] = await Promise.all([
      create(project, tasks),
      create(project, tasks),
      createTask(ctx, world.memberActor, { project, title: 'Single' }),
    ]);
    const numbers = (result: typeof a) => result.tasks.map((task) => Number(task.key.split('-')[1]));
    for (const run of [numbers(a), numbers(b)]) {
      expect(run).toEqual(run.map((_, n) => (run[0] as number) + n));
    }
    const all = [...numbers(a), ...numbers(b), Number(single.key.split('-')[1])];
    expect(new Set(all).size).toBe(21);
  });
});
