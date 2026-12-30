// M11: usage events against Postgres. The recorder (batches, failures, what it refuses to store),
// what browsers and the CLI may send, who may read, the export's paging and the nightly prune.
import type { CliCommandReportInput } from '@zamu/contracts';
import { createDb, schema } from '@zamu/db';
import { eq, sql } from 'drizzle-orm';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { type Actor, assertUsageReader } from './authz';
import type { UsageContext } from './context';
import { Forbidden, Invalid, UsageOff } from './errors';
import { runJob } from './job-handlers';
import { USAGE_PRUNE } from './jobs';
import { taskLifecycle } from './lifecycle';
import {
  addMember,
  createUser,
  createWorld,
  keyActor,
  type TestContext,
  testContext,
  type World,
} from './testing/fixtures';
import { createUsageEventRow, usageEventsOf } from './testing/usage';
import {
  clampClientTime,
  createUsageRecorder,
  listUsageEvents,
  pruneUsageEvents,
  recordBrowserEvents,
  recordCliReports,
  USAGE_BUFFER_LIMIT,
  USAGE_FLUSH_MS,
  USAGE_FLUSH_SIZE,
  type UsageEventRecord,
} from './usage';
import { usageSummary } from './usage-summary';

let ctx: TestContext;

beforeAll(() => {
  ctx = testContext();
});
afterAll(async () => {
  await ctx?.close();
});

const TASK_ROUTE = '/w/$workspace/p/$projectKey/$taskKey';
const routes = new Set([TASK_ROUTE, '/w/$workspace/']);

function apiEvent(world: World, values: Partial<Extract<UsageEventRecord, { kind: 'api' }>> = {}) {
  return {
    kind: 'api',
    workspaceId: world.workspaceId,
    name: 'tasks.update',
    actorId: world.agent.id,
    onBehalfOfId: world.member.id,
    client: 'cli',
    props: { transport: 'rest', method: 'PATCH' },
    ...values,
  } satisfies UsageEventRecord;
}

function report(values: Partial<CliCommandReportInput> = {}): CliCommandReportInput {
  return {
    command: 'tasks update',
    flags: ['--status', '--json'],
    task: 'PM-66',
    exitCode: 1,
    code: 'OPEN_ITEMS',
    durationMs: 412,
    attempts: 1,
    queued: false,
    timedOut: false,
    at: new Date().toISOString(),
    version: '0.17.0',
    machine: 'kaggia',
    branch: 'feat/usage-cli',
    ...values,
  };
}

/** Runs `use` with a recorder that is on, then writes what it recorded. */
async function recording(use: (ctx: UsageContext) => Promise<unknown>): Promise<void> {
  const usage = createUsageRecorder(ctx.db, { enabled: true });
  await use({ ...ctx, usage });
  await usage.stop();
}

describe('createUsageRecorder', () => {
  it('stores an event with every column', async () => {
    const world = await createWorld(ctx.db);
    const usage = createUsageRecorder(ctx.db, { enabled: true });
    const at = new Date('2026-12-30T12:00:00.123Z');
    usage.record(
      apiEvent(world, {
        at,
        clientVersion: '0.17.0',
        route: TASK_ROUTE,
        projectKey: 'pay',
        taskKey: 'PAY-1',
        status: 409,
        code: 'OPEN_ITEMS',
        durationMs: 12.6,
        machine: ' kaggia ',
        branch: 'feat/x',
      }),
    );
    await usage.flush();
    expect(await usageEventsOf(ctx.db, world.workspaceId)).toEqual([
      {
        id: expect.any(String),
        workspaceId: world.workspaceId,
        kind: 'api',
        name: 'tasks.update',
        occurredAt: at,
        actorId: world.agent.id,
        onBehalfOfId: world.member.id,
        client: 'cli',
        clientVersion: '0.17.0',
        route: TASK_ROUTE,
        projectKey: 'PAY',
        taskKey: 'PAY-1',
        status: 409,
        code: 'OPEN_ITEMS',
        durationMs: 13,
        machine: 'kaggia',
        branch: 'feat/x',
        props: { transport: 'rest', method: 'PATCH' },
      },
    ]);
  });

  it('writes one insert per full batch, and the rest when the timer ends', async () => {
    const world = await createWorld(ctx.db);
    const insert = vi.spyOn(ctx.db, 'insert');
    const usage = createUsageRecorder(ctx.db, { enabled: true });
    try {
      for (let i = 0; i < USAGE_FLUSH_SIZE; i++) usage.record(apiEvent(world));
      // record() itself writes nothing.
      expect(insert).not.toHaveBeenCalled();
      await vi.waitFor(async () => {
        expect(await usageEventsOf(ctx.db, world.workspaceId)).toHaveLength(USAGE_FLUSH_SIZE);
      });
      expect(insert).toHaveBeenCalledTimes(1);

      usage.record(apiEvent(world));
      usage.record(apiEvent(world));
      await new Promise((resolve) => setTimeout(resolve, USAGE_FLUSH_MS / 4));
      expect(insert).toHaveBeenCalledTimes(1);
      await vi.waitFor(
        async () => {
          expect(await usageEventsOf(ctx.db, world.workspaceId)).toHaveLength(USAGE_FLUSH_SIZE + 2);
        },
        { timeout: USAGE_FLUSH_MS * 2 },
      );
      expect(insert).toHaveBeenCalledTimes(2);
    } finally {
      insert.mockRestore();
      await usage.stop();
    }
  });

  it('writes the buffer on stop and records nothing after it', async () => {
    const world = await createWorld(ctx.db);
    const usage = createUsageRecorder(ctx.db, { enabled: true });
    usage.record(apiEvent(world));
    await usage.stop();
    usage.record(apiEvent(world));
    await usage.flush();
    expect(await usageEventsOf(ctx.db, world.workspaceId)).toHaveLength(1);
  });

  it('drops everything when not enabled', async () => {
    const world = await createWorld(ctx.db);
    const usage = createUsageRecorder(ctx.db, { enabled: false });
    expect(usage.enabled).toBe(false);
    usage.record(apiEvent(world));
    await usage.flush();
    await usage.stop();
    expect(await usageEventsOf(ctx.db, world.workspaceId)).toEqual([]);
  });

  it('hands a failed insert to onError, throws nothing and goes on with the next batch', async () => {
    const world = await createWorld(ctx.db);
    const closed = createDb(ctx.url);
    await closed.pool.end();
    const onError = vi.fn();
    const usage = createUsageRecorder(closed.db, { enabled: true, onError });
    expect(() => usage.record(apiEvent(world))).not.toThrow();
    await expect(usage.flush()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(1);
    usage.record(apiEvent(world));
    await expect(usage.stop()).resolves.toBeUndefined();
    expect(onError).toHaveBeenCalledTimes(2);
  });

  it('survives a logger that throws', async () => {
    const world = await createWorld(ctx.db);
    const closed = createDb(ctx.url);
    await closed.pool.end();
    const usage = createUsageRecorder(closed.db, {
      enabled: true,
      onError: () => {
        throw new Error('no log');
      },
    });
    usage.record(apiEvent(world));
    await expect(usage.stop()).resolves.toBeUndefined();
  });

  it('keeps the other events of a batch when a workspace is gone', async () => {
    const world = await createWorld(ctx.db);
    const onError = vi.fn();
    const usage = createUsageRecorder(ctx.db, { enabled: true, onError });
    usage.record(apiEvent(world));
    usage.record(apiEvent(world, { workspaceId: crypto.randomUUID(), name: 'fn.deleteWorkspace' }));
    usage.record(apiEvent(world));
    await usage.stop();
    expect(await usageEventsOf(ctx.db, world.workspaceId)).toHaveLength(2);
    expect(onError).not.toHaveBeenCalled();
  });

  it('holds a bounded number of events and reports the overflow once', async () => {
    const world = await createWorld(ctx.db);
    const closed = createDb(ctx.url);
    await closed.pool.end();
    const onError = vi.fn();
    const usage = createUsageRecorder(closed.db, { enabled: true, onError });
    // Nothing is awaited, so no write starts in between.
    for (let i = 0; i < USAGE_BUFFER_LIMIT + 5; i++) usage.record(apiEvent(world));
    expect(onError).toHaveBeenCalledTimes(1);
    await usage.stop();
  });

  it('stores no text a person wrote: it clears what does not fit and drops what cannot be named', async () => {
    const world = await createWorld(ctx.db);
    const onError = vi.fn();
    const usage = createUsageRecorder(ctx.db, { enabled: true, onError });
    const text = 'Fix the payout bug';
    usage.record(
      apiEvent(world, {
        route: 'https://zamu.example.com/w/acme?q=payout',
        projectKey: text,
        taskKey: text,
        code: text,
        clientVersion: text,
        props: { transport: 'rest', method: 'PATCH', title: text } as never,
      }),
    );
    usage.record(apiEvent(world, { name: text }));
    const ui = { ...apiEvent(world), client: 'browser', kind: 'ui', name: 'tasks.search' } as const;
    usage.record({ ...ui, props: { value: text } });
    await usage.stop();
    const rows = await usageEventsOf(ctx.db, world.workspaceId);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      route: null,
      projectKey: null,
      taskKey: null,
      code: null,
      clientVersion: null,
      props: { transport: 'rest', method: 'PATCH' },
    });
    expect(JSON.stringify(rows)).not.toContain('payout');
    expect(onError).toHaveBeenCalledTimes(2);
  });
});

describe('clampClientTime', () => {
  const now = new Date('2026-12-30T12:00:00Z');
  it.each([
    ['now', '2026-12-30T12:00:00Z', true],
    ['7 days ago', '2026-12-23T12:00:00Z', true],
    ['more than 7 days ago', '2026-12-23T11:59:59Z', false],
    ['in the future', '2026-12-30T12:00:01Z', false],
  ])('%s', (_name, at, kept) => {
    expect(clampClientTime(at, now)).toEqual(kept ? new Date(at) : now);
  });
});

describe('recordBrowserEvents', () => {
  it('stores the views and interface events of a signed-in person', async () => {
    const world = await createWorld(ctx.db);
    const at = new Date(Date.now() - 60_000).toISOString();
    await recording((c) =>
      recordBrowserEvents(
        c,
        world.memberActor,
        {
          events: [
            {
              kind: 'view',
              name: TASK_ROUTE,
              at,
              project: 'pay',
              task: 'pay-1',
              durationMs: 180,
              visibleMs: 9_000,
            },
            { kind: 'ui', name: 'home.tab', value: 'agents', at, route: '/w/$workspace/' },
            // The address of a page and a page that is not in the app.
            { kind: 'view', name: '/w/acme/p/PAY', at, visibleMs: 1 },
            { kind: 'ui', name: 'tasks.search', at, route: '/w/acme/p/PAY', task: 'not a key' },
          ],
        },
        { routes, client: 'desktop', clientVersion: '0.17.0' },
      ),
    );
    const rows = await usageEventsOf(ctx.db, world.workspaceId);
    expect(
      rows.map(({ kind, name, route, taskKey, props }) => ({ kind, name, route, taskKey, props })),
    ).toEqual([
      { kind: 'view', name: TASK_ROUTE, route: null, taskKey: 'PAY-1', props: { visibleMs: 9_000 } },
      { kind: 'ui', name: 'home.tab', route: '/w/$workspace/', taskKey: null, props: { value: 'agents' } },
      { kind: 'ui', name: 'tasks.search', route: null, taskKey: null, props: { value: null } },
    ]);
    expect(rows[0]).toMatchObject({
      actorId: world.member.id,
      onBehalfOfId: null,
      client: 'desktop',
      clientVersion: '0.17.0',
      projectKey: 'PAY',
      durationMs: 180,
      occurredAt: new Date(at),
    });
  });

  it('refuses API keys, unknown names and values, and more than 50 events', async () => {
    const world = await createWorld(ctx.db);
    const at = new Date().toISOString();
    const event = { kind: 'ui', name: 'quickcreate.open', at } as const;
    await recording(async (c) => {
      const send = (actor: Actor, events: unknown[]) =>
        recordBrowserEvents(c, actor, { events: events as never }, { routes });
      await expect(send(world.agentActor, [event])).rejects.toThrow(Forbidden);
      const ownKey: Actor = {
        ...world.ownerActor,
        scope: { projects: 'all', access: 'write' },
        apiKeyId: crypto.randomUUID(),
      };
      await expect(send(ownKey, [event])).rejects.toThrow(Forbidden);
      await expect(send(world.memberActor, [{ ...event, name: 'task.title' }])).rejects.toThrow(Invalid);
      await expect(send(world.memberActor, [{ ...event, value: 'Fix the payout bug' }])).rejects.toThrow(
        Invalid,
      );
      await expect(send(world.memberActor, Array(51).fill(event))).rejects.toThrow(Invalid);
      await send(world.memberActor, Array(50).fill(event));
    });
    expect(await usageEventsOf(ctx.db, world.workspaceId)).toHaveLength(50);
  });
});

describe('recordCliReports', () => {
  it('stores the reports of any API key as cli events of its owner', async () => {
    const world = await createWorld(ctx.db);
    const old = new Date(Date.now() - 30 * 86_400_000).toISOString();
    await recording((c) =>
      recordCliReports(c, keyActor(world, { projects: [], access: 'read' }), {
        reports: [
          report({ at: new Date(Date.now() - 1_000).toISOString() }),
          report({ command: 'tasks', code: 'UNKNOWN_COMMAND', unknown: 'frobnicate', task: null, at: old }),
        ],
      }),
    );
    const [first, second] = await usageEventsOf(ctx.db, world.workspaceId);
    expect(first).toMatchObject({
      kind: 'cli',
      name: 'tasks update',
      actorId: world.agent.id,
      onBehalfOfId: world.member.id,
      client: 'cli',
      clientVersion: '0.17.0',
      taskKey: 'PM-66',
      status: 1,
      code: 'OPEN_ITEMS',
      durationMs: 412,
      machine: 'kaggia',
      branch: 'feat/usage-cli',
      props: { flags: ['--status', '--json'], unknown: null, attempts: 1, queued: false, timedOut: false },
    });
    expect(second).toMatchObject({ name: 'tasks', props: { unknown: 'frobnicate' } });
    // A report from a month ago gets the server's time.
    expect(Date.now() - (second?.occurredAt.getTime() ?? 0)).toBeLessThan(60_000);
  });

  it('refuses sessions, flag values and more than 100 reports', async () => {
    const world = await createWorld(ctx.db);
    await recording(async (c) => {
      const send = (actor: Actor, reports: CliCommandReportInput[]) =>
        recordCliReports(c, actor, { reports });
      await expect(send(world.ownerActor, [report()])).rejects.toThrow(Forbidden);
      await expect(send(world.agentActor, [report({ flags: ['--title=Fix it'] })])).rejects.toThrow(Invalid);
      await expect(send(world.agentActor, Array(101).fill(report()))).rejects.toThrow(Invalid);
      await send(world.agentActor, Array(100).fill(report()));
    });
    expect(await usageEventsOf(ctx.db, world.workspaceId)).toHaveLength(100);
  });
});

describe('with the switch off', () => {
  it.each([
    ['no recorder', undefined],
    ['a recorder that is not enabled', false],
  ])('%s: both ingest calls store nothing, the reads answer USAGE_OFF', async (_name, enabled) => {
    const world = await createWorld(ctx.db);
    const off: UsageContext = {
      db: ctx.db,
      ...(enabled === undefined ? {} : { usage: createUsageRecorder(ctx.db, { enabled }) }),
    };
    await recordBrowserEvents(
      off,
      world.memberActor,
      { events: [{ kind: 'ui', name: 'quickcreate.open', at: new Date().toISOString() }] },
      { routes },
    );
    await recordCliReports(off, world.agentActor, { reports: [report()] });
    await off.usage?.stop();
    expect(await usageEventsOf(ctx.db, world.workspaceId)).toEqual([]);

    await expect(listUsageEvents(off, world.ownerActor)).rejects.toThrow(UsageOff);
    await expect(usageSummary(off, world.ownerActor, {}, { routes })).rejects.toMatchObject({
      code: 'USAGE_OFF',
    });
    // Who may not read learns that first.
    await expect(listUsageEvents(off, world.memberActor)).rejects.toThrow(Forbidden);
  });
});

describe('who may read usage', () => {
  let world: World;
  let on: UsageContext;
  const readers: Record<string, Actor> = {};

  beforeAll(async () => {
    world = await createWorld(ctx.db);
    on = { ...ctx, usage: createUsageRecorder(ctx.db, { enabled: true }) };
    const all = { projects: 'all' as const, access: 'read' as const };
    const one = { projects: [crypto.randomUUID()], access: 'write' as const };
    const withKey = (actor: Actor, scope: NonNullable<Actor['scope']>): Actor => ({
      ...actor,
      scope,
      apiKeyId: crypto.randomUUID(),
    });
    const admin = await createUser(ctx.db, { name: 'Ada' });
    const adminActor = await addMember(ctx.db, world.workspaceId, admin, 'admin');
    const agentOf = async (responsible: { id: string }, role: 'member' | 'admin' = 'member') => {
      const agent = await createUser(ctx.db, {
        name: `agent-${crypto.randomUUID().slice(0, 8)}`,
        kind: 'agent',
        responsibleUserId: responsible.id,
      });
      const actor = await addMember(ctx.db, world.workspaceId, agent, role);
      return { ...actor, onBehalfOfId: responsible.id };
    };
    const adminAgent = await agentOf(admin);
    Object.assign(readers, {
      owner: world.ownerActor,
      admin: adminActor,
      'admin key for all projects': withKey(adminActor, all),
      'admin key for one project': withKey(adminActor, one),
      member: world.memberActor,
      'member key for all projects': withKey(world.memberActor, all),
      "owner's agent": withKey(await agentOf(world.owner), all),
      "admin's agent": withKey(adminAgent, all),
      "admin's agent, key for one project": withKey(adminAgent, one),
      "member's agent": world.agentActor,
      "member's agent with the admin role": withKey(await agentOf(world.member, 'admin'), all),
    } satisfies Record<string, Actor>);
  });

  it.each([
    ['owner', true],
    ['admin', true],
    ['admin key for all projects', true],
    ['admin key for one project', false],
    ['member', false],
    ['member key for all projects', false],
    ["owner's agent", true],
    ["admin's agent", true],
    ["admin's agent, key for one project", false],
    ["member's agent", false],
    ["member's agent with the admin role", false],
  ])('%s: %s', async (name, allowed) => {
    const actor = readers[name] as Actor;
    if (allowed) {
      await expect(listUsageEvents(on, actor)).resolves.toMatchObject({ nextCursor: null });
      return;
    }
    // The same rule guards every read.
    await expect(listUsageEvents(on, actor)).rejects.toThrow(Forbidden);
    await expect(taskLifecycle(on, actor)).rejects.toThrow(Forbidden);
    await expect(usageSummary(on, actor, {}, { routes })).rejects.toThrow(Forbidden);
  });

  it("an agent loses access when its person stops being an admin, and an admin elsewhere doesn't count", async () => {
    const other = await createWorld(ctx.db);
    const boss = await createUser(ctx.db, { name: 'Bo' });
    await addMember(ctx.db, other.workspaceId, boss, 'admin');
    await addMember(ctx.db, world.workspaceId, boss, 'admin');
    const actor: Actor = { ...world.agentActor, onBehalfOfId: boss.id };
    await expect(assertUsageReader(ctx, actor)).resolves.toBeUndefined();
    await ctx.db
      .update(schema.member)
      .set({ role: 'member' })
      .where(
        sql`${schema.member.userId} = ${boss.id} and ${schema.member.organizationId} = ${world.workspaceId}`,
      );
    await expect(assertUsageReader(ctx, actor)).rejects.toThrow(Forbidden);
  });
});

describe('listUsageEvents', () => {
  let world: World;
  let on: UsageContext;
  const day = (n: number, text = '12:00:00Z') => new Date(`2026-12-0${n}T${text}`);

  beforeAll(async () => {
    world = await createWorld(ctx.db);
    on = { ...ctx, usage: createUsageRecorder(ctx.db, { enabled: true }) };
    const row = (values: Partial<typeof schema.usageEvent.$inferInsert>) =>
      createUsageEventRow(ctx.db, { workspaceId: world.workspaceId, actorId: world.agent.id, ...values });
    // Written out of order; three share a time.
    await row({ name: 'tasks.list', occurredAt: day(3) });
    await row({ name: 'tasks.get', occurredAt: day(1) });
    for (const name of ['me.get', 'home.get', 'inbox.count']) await row({ name, occurredAt: day(2) });
    await row({
      kind: 'cli',
      name: 'tasks show',
      occurredAt: day(4),
      status: 0,
      props: { flags: ['--json'], unknown: null, attempts: 1, queued: false, timedOut: false },
    });
  });

  const names = async (input: Parameters<typeof listUsageEvents>[2]) =>
    (await listUsageEvents(on, world.ownerActor, input)).items.map((event) => event.name);

  it('answers in time order with ids for members and typed props', async () => {
    const page = await listUsageEvents(on, world.ownerActor);
    expect(page.items.map((event) => event.name)).toEqual([
      'tasks.get',
      'me.get',
      'home.get',
      'inbox.count',
      'tasks.list',
      'tasks show',
    ]);
    expect(page.items.at(-1)).toEqual({
      id: expect.any(String),
      kind: 'cli',
      name: 'tasks show',
      at: '2026-12-04T12:00:00.000Z',
      actorId: world.agent.id,
      onBehalfOfId: null,
      client: 'cli',
      clientVersion: null,
      route: null,
      project: null,
      task: null,
      status: 0,
      code: null,
      durationMs: null,
      machine: null,
      branch: null,
      props: { flags: ['--json'], unknown: null, attempts: 1, queued: false, timedOut: false },
    });
    expect(page.nextCursor).toBeNull();
    expect(JSON.stringify(page)).not.toContain(world.agent.name);
  });

  it('filters by kind and window: since is included, until is not', async () => {
    expect(await names({ kind: 'cli' })).toEqual(['tasks show']);
    expect(await names({ kind: ['view', 'ui'] })).toEqual([]);
    expect(await names({ since: day(3).toISOString() })).toEqual(['tasks.list', 'tasks show']);
    expect(await names({ until: day(2).toISOString() })).toEqual(['tasks.get']);
    await expect(
      listUsageEvents(on, world.ownerActor, { since: day(3).toISOString(), until: day(2).toISOString() }),
    ).rejects.toThrow(Invalid);
  });

  it.each([1, 2, 4, 6])('pages of %i return every event once, in order', async (limit) => {
    const seen: string[] = [];
    let cursor: string | undefined;
    do {
      const page = await listUsageEvents(on, world.ownerActor, { limit, cursor });
      expect(page.items.length).toBeLessThanOrEqual(limit);
      seen.push(...page.items.map((event) => event.id));
      cursor = page.nextCursor ?? undefined;
    } while (cursor);
    expect(seen).toEqual((await usageEventsOf(ctx.db, world.workspaceId)).map((row) => row.id));
  });

  it('takes at most 1,000 a page and refuses a broken cursor', async () => {
    await expect(listUsageEvents(on, world.ownerActor, { limit: 1_001 })).rejects.toThrow(Invalid);
    await expect(listUsageEvents(on, world.ownerActor, { limit: 1_000 })).resolves.toBeDefined();
    await expect(listUsageEvents(on, world.ownerActor, { cursor: 'nope' })).rejects.toThrow(Invalid);
  });

  it('never shows one workspace the events of another', async () => {
    const other = await createWorld(ctx.db);
    const theirs = await createUsageEventRow(ctx.db, { workspaceId: other.workspaceId, taskKey: 'PAY-1' });
    const ours = await listUsageEvents(on, world.ownerActor);
    expect(ours.items).toHaveLength(6);
    expect(ours.items.map((event) => event.id)).not.toContain(theirs.id);
    const page = await listUsageEvents(on, other.ownerActor);
    expect(page.items.map((event) => event.id)).toEqual([theirs.id]);
  });
});

describe('pruneUsageEvents', () => {
  it('deletes events of 181 days ago and keeps those of 179 days ago, in every workspace', async () => {
    const [one, two] = [await createWorld(ctx.db), await createWorld(ctx.db)];
    // Far in the past, so the cutoff never reaches the rows of tests running alongside.
    const now = new Date('2002-01-01T03:30:00Z');
    const daysAgo = (days: number) => new Date(now.getTime() - days * 86_400_000);
    const kept: string[] = [];
    for (const { workspaceId } of [one, two]) {
      await createUsageEventRow(ctx.db, { workspaceId, occurredAt: daysAgo(181) });
      kept.push((await createUsageEventRow(ctx.db, { workspaceId, occurredAt: daysAgo(179) })).id);
    }
    expect(await pruneUsageEvents(ctx, { now })).toEqual({ deleted: 2 });
    const left = [
      ...(await usageEventsOf(ctx.db, one.workspaceId)),
      ...(await usageEventsOf(ctx.db, two.workspaceId)),
    ];
    expect(left.map((row) => row.id)).toEqual(kept);
    // The job, two days later, takes the rest.
    expect(await runJob(ctx, USAGE_PRUNE, { now: '2002-01-03T03:30:00Z' })).toEqual({ deleted: 2 });
  });

  it('deletes more than one batch in one run', async () => {
    const { workspaceId } = await createWorld(ctx.db);
    await ctx.db.execute(sql`insert into usage_event (workspace_id, kind, name, occurred_at, client)
      select ${workspaceId}, 'api', 'tasks.get', '1999-01-01'::timestamptz, 'cli' from generate_series(1, 10001)`);
    expect(await pruneUsageEvents(ctx, { now: new Date('2000-01-01T00:00:00Z') })).toEqual({
      deleted: 10_001,
    });
    const rows = await ctx.db
      .select({ id: schema.usageEvent.id })
      .from(schema.usageEvent)
      .where(eq(schema.usageEvent.workspaceId, workspaceId));
    expect(rows).toEqual([]);
  });
});
