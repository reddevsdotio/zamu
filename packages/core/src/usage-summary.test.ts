// The usage summary (M11, PM-79) against Postgres: raw events and histories go in, and every number
// of the report is worked out by hand. Times are hours after T0; the window is T0 to 100 hours later.
import { USAGE_UI_EVENT_NAMES, type UsageSummary } from '@zamu/contracts';
import { schema } from '@zamu/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { UsageContext } from './context';
import { createProject } from './projects';
import {
  createTaskRow,
  createUser,
  createWorld,
  randomProjectKey,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';
import { createUsageEventRow } from './testing/usage';
import { createUsageRecorder } from './usage';
import { USAGE_SUMMARY_LIST_LIMIT, usageSummary } from './usage-summary';

const HOUR = 3_600_000;
const T0 = new Date('2026-12-01T00:00:00Z');
const at = (hours: number) => new Date(T0.getTime() + hours * HOUR);
const iso = (hours: number) => at(hours).toISOString();

const HOME = '/w/$workspace/';
const TASK = '/w/$workspace/p/$projectKey/$taskKey';
const INBOX = '/w/$workspace/inbox';
const CYCLES = '/w/$workspace/p/$projectKey/cycles';
const routes = new Set([HOME, TASK, INBOX, CYCLES]);

let base: TestContext;
let ctx: UsageContext;
beforeAll(() => {
  base = testContext();
  ctx = { ...base, now: () => at(100), usage: createUsageRecorder(base.db, { enabled: true }) };
});
afterAll(async () => {
  await base?.close();
});

type EventValues = Partial<typeof schema.usageEvent.$inferInsert>;
const WINDOW = { since: iso(0), until: iso(100) };
const read = (world: World, input = WINDOW) => usageSummary(ctx, world.ownerActor, input, { routes });

describe('what the events say', () => {
  let world: World;
  let summary: UsageSummary;

  beforeAll(async () => {
    world = await createWorld(base.db);
    const add = (values: EventValues) =>
      createUsageEventRow(base.db, {
        workspaceId: world.workspaceId,
        actorId: world.agent.id,
        onBehalfOfId: world.member.id,
        occurredAt: at(10),
        ...values,
      });
    const view = (name: string, durationMs: number | null, visibleMs: number, values: EventValues = {}) =>
      add({ kind: 'view', name, client: 'browser', durationMs, props: { visibleMs }, ...values });
    await view(HOME, 100, 1_000);
    await view(HOME, 200, 2_000);
    await view(HOME, 300, 3_000);
    await view(TASK, 1_000, 60_000);
    await view(TASK, 2_000, 60_000);
    await view(INBOX, null, 500);
    // Outside the window: since is included, until is not.
    await view(CYCLES, 1, 1, { occurredAt: at(-0.1) });
    await view(CYCLES, 1, 1, { occurredAt: at(100) });

    const ui = (name: string, value: string | null) =>
      add({ kind: 'ui', name, client: 'browser', props: { value } });
    await ui('shortcut', 'G H');
    await ui('shortcut', 'G H');
    await ui('shortcut', 'C');
    await ui('quickcreate.open', null);

    const call = (name: string, durationMs: number, values: EventValues = {}) =>
      add({ name, durationMs, ...values });
    await call('tasks.list', 10);
    await call('tasks.list', 20);
    await call('tasks.list', 30);
    await call('tasks.list', 40);
    await call('tasks.update', 500, { code: 'OPEN_ITEMS', status: 409 });
    await call('tasks.update', 700, { code: 'OPEN_ITEMS', status: 409 });
    await call('tasks.create', 90, { code: 'FORBIDDEN', status: 403 });

    const command = (name: string, status: number, values: EventValues = {}, props = {}) =>
      add({
        kind: 'cli',
        name,
        status,
        props: { flags: [], unknown: null, attempts: 1, queued: false, timedOut: false, ...props },
        ...values,
      });
    await command('tasks list', 0);
    await command('tasks list', 0);
    await command('tasks update', 0, {}, { queued: true });
    await command('tasks update', 1, { code: 'OPEN_ITEMS' });
    await command('tasks update', 1, { code: 'TIMEOUT' }, { timedOut: true });
    await command('tasks', 2, { code: 'UNKNOWN_COMMAND' }, { unknown: 'edit' });
    await command('zamu', 2, { code: 'UNKNOWN_COMMAND' }, { unknown: 'edit' });
    await command('zamu', 2, { code: 'UNKNOWN_COMMAND' }, { unknown: null });
    await command('tasks list', 2, { code: 'UNKNOWN_FLAG' }, { unknown: 'state' });
    await command('tasks update', 2, { code: 'UNKNOWN_FLAG' }, { unknown: 'state' });

    summary = await read(world);
  });

  it('ranks screens by views, by visible time and by load time, and names the unopened ones', () => {
    const home = { route: HOME, views: 3, visibleMs: 6_000 };
    const task = { route: TASK, views: 2, visibleMs: 120_000 };
    const inbox = { route: INBOX, views: 1, visibleMs: 500 };
    expect(summary.since).toBe(iso(0));
    expect(summary.until).toBe(iso(100));
    expect(summary.screens).toEqual({
      byViews: [home, task, inbox],
      byVisibleTime: [task, home, inbox],
      unused: [CYCLES],
      // 95% of the way from the first to the last: 1,000 + 0.95 × 1,000 and 200 + 0.9 × 100.
      slowest: [
        { route: TASK, views: 2, medianMs: 1_500, p95Ms: 1_950 },
        { route: HOME, views: 3, medianMs: 200, p95Ms: 290 },
      ],
    });
  });

  it('counts interface events by value, and names the ones that never fired', () => {
    expect(summary.interface.events).toEqual([
      { name: 'shortcut', value: 'G H', count: 2 },
      { name: 'quickcreate.open', value: null, count: 1 },
      { name: 'shortcut', value: 'C', count: 1 },
    ]);
    expect(summary.interface.unused).toHaveLength(USAGE_UI_EVENT_NAMES.length - 2);
    expect(summary.interface.unused).toContain('palette.open');
    expect(summary.interface.unused).not.toContain('shortcut');
  });

  it('ranks procedures by calls and by duration, and counts refusals by code and procedure', () => {
    // 10, 20, 30, 40: the median is 25, and 95% of the way is 30 + 0.85 × 10.
    const list = { name: 'tasks.list', calls: 4, medianMs: 25, p95Ms: 39 };
    const update = { name: 'tasks.update', calls: 2, medianMs: 600, p95Ms: 690 };
    const create = { name: 'tasks.create', calls: 1, medianMs: 90, p95Ms: 90 };
    expect(summary.procedures).toEqual({
      byCalls: [list, update, create],
      slowest: [update, create, list],
      refusals: [
        { code: 'OPEN_ITEMS', procedure: 'tasks.update', count: 2 },
        { code: 'FORBIDDEN', procedure: 'tasks.create', count: 1 },
      ],
    });
  });

  it('counts CLI commands, usage errors, queued writes and time-outs', () => {
    expect(summary.cli).toEqual({
      commands: [
        { command: 'tasks update', runs: 4, failed: 3 },
        { command: 'tasks list', runs: 3, failed: 1 },
        { command: 'zamu', runs: 2, failed: 2 },
        { command: 'tasks', runs: 1, failed: 1 },
      ],
      unknownCommands: [{ name: 'edit', count: 2 }],
      unknownFlags: [
        { command: 'tasks list', name: 'state', count: 1 },
        { command: 'tasks update', name: 'state', count: 1 },
      ],
      queued: 1,
      timedOut: 1,
    });
  });

  it('answers with empty lists when nothing was recorded', async () => {
    const quiet = await createWorld(base.db);
    expect(await read(quiet)).toEqual({
      since: iso(0),
      until: iso(100),
      screens: { byViews: [], byVisibleTime: [], unused: [HOME, INBOX, TASK, CYCLES].sort(), slowest: [] },
      interface: { events: [], unused: USAGE_UI_EVENT_NAMES },
      procedures: { byCalls: [], slowest: [], refusals: [] },
      cli: { commands: [], unknownCommands: [], unknownFlags: [], queued: 0, timedOut: 0 },
      repeatedReads: [],
      projects: [],
    });
    // The default window is the last 30 days.
    const standard = await usageSummary(ctx, quiet.ownerActor, {}, { routes });
    expect([standard.since, standard.until]).toEqual([iso(100 - 30 * 24), iso(100)]);
  });
});

describe('repeated reads', () => {
  it('lists tasks one member read more than 3 times within an hour, with the most in any hour', async () => {
    const world = await createWorld(base.db);
    const reads = async (task: string, minutes: number[], values: EventValues = {}) => {
      for (const minute of minutes) {
        await createUsageEventRow(base.db, {
          workspaceId: world.workspaceId,
          actorId: world.agent.id,
          taskKey: task,
          occurredAt: at(10 + minute / 60),
          ...values,
        });
      }
    };
    await reads('PM-1', [0, 10, 20, 30, 40, 300]); // five in an hour
    await reads('PM-2', [0, 20, 40, 60]); // four, an hour from first to last
    await reads('PM-3', [0, 20, 40, 61]); // never four in an hour
    await reads('PM-4', [0, 10, 20]); // three
    await reads('PM-5', [0, 10]); // two members, two each
    await reads('PM-5', [5, 15], { actorId: world.owner.id });
    await reads('PM-6', [0, 1, 2, 3], { client: 'browser' }); // the web app refetches by itself
    await reads('PM-7', [0, 1, 2, 3], { name: 'tasks.update' });
    await reads('PM-8', [0, 1, 2, 3], { actorId: null });
    const agent = { id: world.agent.id, name: world.agent.name, kind: 'agent' };
    expect((await read(world)).repeatedReads).toEqual([
      { task: 'PM-1', actor: agent, reads: 5 },
      { task: 'PM-2', actor: agent, reads: 4 },
    ]);
  });
});

type Move = [hours: number, left: string | null, set: string, who: 'person' | 'agent' | 'git'];

/** A task with this history; a null `left` is its creation. */
async function taskWith(
  world: World,
  projectId: string,
  moves: Move[],
  values: Partial<typeof schema.task.$inferInsert> = {},
): Promise<number> {
  const [last, , status] = moves.at(-1) as Move;
  const row = await createTaskRow(base.db, projectId, {
    createdById: world.owner.id,
    createdAt: at(moves[0]?.[0] ?? 0),
    updatedAt: at(last),
    status: status as 'todo',
    closedAt: status === 'done' || status === 'canceled' ? at(last) : null,
    ...values,
  });
  await base.db.insert(schema.activity).values(
    moves.map(([hours, from, to, who]) => ({
      workspaceId: world.workspaceId,
      projectId,
      taskId: row.id,
      type: from === null ? ('task.created' as const) : ('task.updated' as const),
      changes: [{ field: 'status', from, to }],
      actorId: who === 'git' ? null : who === 'agent' ? world.agent.id : world.owner.id,
      origin: who === 'git' ? ('git' as const) : ('app' as const),
      createdAt: at(hours),
    })),
  );
  return row.number;
}

describe('the life of tasks, per project', () => {
  let world: World;
  let pay: { id: string; key: string };
  let quiet: { id: string; key: string };
  const project = async (summary: Promise<UsageSummary>, key = pay.key) =>
    (await summary).projects.find((entry) => entry.key === key);

  beforeAll(async () => {
    world = await createWorld(base.db);
    pay = await createProject(base, world.ownerActor, { name: 'Payments', key: randomProjectKey() });
    quiet = await createProject(base, world.ownerActor, { name: 'Quiet', key: randomProjectKey() });
    // In review 4 h, reviewed at once.
    await taskWith(world, pay.id, [
      [0, null, 'in_progress', 'agent'],
      [2, 'in_progress', 'in_review', 'agent'],
      [6, 'in_review', 'done', 'person'],
    ]);
    // Sent back twice; the wait runs from 12 h to 24 h.
    await taskWith(world, pay.id, [
      [10, null, 'in_progress', 'agent'],
      [12, 'in_progress', 'in_review', 'agent'],
      [14, 'in_review', 'in_progress', 'person'],
      [18, 'in_progress', 'in_review', 'agent'],
      [19, 'in_review', 'todo', 'person'],
      [20, 'todo', 'in_review', 'agent'],
      [24, 'in_review', 'done', 'person'],
    ]);
    // Sent back once, and hidden or later than the window: neither counts.
    await taskWith(world, pay.id, [
      [30, null, 'done', 'person'],
      [32, 'done', 'todo', 'person'],
    ]);
    await taskWith(
      world,
      pay.id,
      [
        [40, null, 'done', 'person'],
        [41, 'done', 'todo', 'person'],
      ],
      { hiddenAt: at(42) },
    );
    await taskWith(world, pay.id, [
      [50, null, 'in_review', 'agent'],
      [120, 'in_review', 'todo', 'person'],
    ]);
  });

  it('gives the median and 90th percentile per status, the review wait and the tasks sent back', async () => {
    expect(await project(read(world))).toEqual({
      key: pay.key,
      name: 'Payments',
      statuses: [
        { status: 'todo', intervals: 1, medianMs: HOUR, p90Ms: HOUR },
        // 2, 2 and 4 hours: 90% of the way is 2 + 0.8 × 2.
        { status: 'in_progress', intervals: 3, medianMs: 2 * HOUR, p90Ms: 3.6 * HOUR },
        // 1, 2, 4 and 4 hours.
        { status: 'in_review', intervals: 4, medianMs: 3 * HOUR, p90Ms: 4 * HOUR },
        { status: 'done', intervals: 1, medianMs: 2 * HOUR, p90Ms: 2 * HOUR },
      ],
      // 4 and 12 hours.
      medianReviewWaitMs: 8 * HOUR,
      sentBack: [
        { task: `${pay.key}-2`, times: 2 },
        { task: `${pay.key}-3`, times: 1 },
      ],
      stuck: [],
    });
    expect(await project(read(world), quiet.key)).toEqual({
      key: quiet.key,
      name: 'Quiet',
      statuses: [],
      medianReviewWaitMs: null,
      sentBack: [],
      stuck: [],
    });
  });

  it('counts the review waits a merge request or a person started', async () => {
    const { id, key } = await createProject(base, world.ownerActor, {
      name: 'Reviews',
      key: randomProjectKey(),
    });
    await taskWith(world, id, [
      [0, null, 'in_progress', 'agent'],
      [1, 'in_progress', 'in_review', 'git'],
      [7, 'in_review', 'done', 'git'],
    ]);
    await taskWith(world, id, [
      [0, null, 'todo', 'person'],
      [3, 'todo', 'in_review', 'person'],
      [5, 'in_review', 'done', 'person'],
    ]);
    // 6 and 2 hours.
    expect((await project(read(world), key))?.medianReviewWaitMs).toBe(4 * HOUR);
  });

  it('counts what ended in the window, also when it began before', async () => {
    // From 14 h up to 24 h: In review 2 h and 1 h, In progress 4 h, Todo 1 h; Done at 24 h is outside.
    expect(await project(read(world, { since: iso(14), until: iso(24) }))).toMatchObject({
      statuses: [
        { status: 'todo', intervals: 1, medianMs: HOUR },
        { status: 'in_progress', intervals: 1, medianMs: 4 * HOUR },
        { status: 'in_review', intervals: 2, medianMs: 1.5 * HOUR },
      ],
      medianReviewWaitMs: null,
      sentBack: [{ task: `${pay.key}-2`, times: 2 }],
    });
  });

  it('lists the 10 tasks stuck longest, whatever the window', async () => {
    const { id, key } = await createProject(base, world.ownerActor, {
      name: 'Stuck',
      key: randomProjectKey(),
    });
    for (let hours = 1; hours <= 10; hours++) {
      await taskWith(world, id, [
        [0, null, 'in_progress', 'agent'],
        [hours, 'in_progress', 'done', 'person'],
      ]);
    }
    // The limit is 9.1 hours. Tasks 11 to 22 wait since 60 h, 61 h ... 71 h, task 23 since 95 h.
    for (let n = 0; n < 12; n++) await taskWith(world, id, [[60 + n, null, 'in_progress', 'agent']]);
    await taskWith(world, id, [[95, null, 'in_progress', 'agent']]);
    // Longer than all of them, but archived, or in a status without a limit.
    await taskWith(world, id, [[1, null, 'in_progress', 'agent']], { archivedAt: at(2) });
    await taskWith(world, id, [[1, null, 'todo', 'agent']]);
    const stuck = (await project(read(world, { since: iso(98), until: iso(99) }), key))?.stuck;
    expect(stuck).toHaveLength(10);
    expect(stuck?.[0]).toEqual({ task: `${key}-11`, status: 'in_progress', since: iso(60), ms: 40 * HOUR });
    expect(stuck?.at(-1)).toMatchObject({ task: `${key}-20`, ms: 31 * HOUR });
  });

  it(`stops open-ended lists at ${USAGE_SUMMARY_LIST_LIMIT}, most first`, async () => {
    const busy = await createWorld(base.db);
    const person = await createUser(base.db, { name: 'Bo' });
    await base.db.insert(schema.usageEvent).values(
      Array.from({ length: USAGE_SUMMARY_LIST_LIMIT + 2 }, (_, n) =>
        Array.from({ length: n === 101 ? 2 : 1 }, () => ({
          workspaceId: busy.workspaceId,
          kind: 'cli' as const,
          name: 'zamu',
          client: 'cli' as const,
          actorId: person.id,
          code: 'UNKNOWN_COMMAND',
          status: 2,
          occurredAt: at(5),
          props: { unknown: `word-${n}`, queued: false, timedOut: false },
        })),
      ).flat(),
    );
    const { unknownCommands } = (await read(busy)).cli;
    expect(unknownCommands).toHaveLength(USAGE_SUMMARY_LIST_LIMIT);
    expect(unknownCommands[0]).toEqual({ name: 'word-101', count: 2 });
  });
});
