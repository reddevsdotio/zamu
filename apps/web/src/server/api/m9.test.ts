// M9 through /api/v1: the Inbox (list, count, mark read, mark unread, mark all read) for a person's
// session, a person's key and an agent's key, a read-only key that may read but not mark, another
// workspace's slug (403 WORKSPACE_MISMATCH for keys, a separate Inbox for a person in both), and
// the notification switches on /me. Each test builds its own workspace in a throwaway database and
// writes notification rows directly, so the counts don't depend on the order the tests run in or on
// which changes core turns into notifications.
import { createAuth } from '@zamu/auth';
import { DEFAULT_NOTIFICATION_SETTINGS } from '@zamu/contracts';
import { type CoreContext, createApiKey, createProject } from '@zamu/core';
import {
  addMember,
  createTaskRow,
  createWorld,
  isoDate,
  projectRow,
  randomProjectKey,
  randomWorkspaceSlug,
  type World,
} from '@zamu/core/testing/fixtures';
import { schema } from '@zamu/db';
import { createTestDatabase, type TestDatabase } from '@zamu/db/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFetchHandler } from './index';

const ORIGIN = 'http://localhost:3000';
const SECRET = 'test-secret-test-secret-test-secret-0123';
const PASSWORD = 'correct horse battery';
const HOUR = 3_600_000;

let database: TestDatabase;
let core: CoreContext;
let handle: (request: Request) => Promise<Response>;

type Auth = { cookie: string } | { key: string } | null;

interface CallOptions {
  auth?: Auth;
  body?: unknown;
  /** The x-zamu-workspace header; omitted when null. */
  slug: string | null;
}

async function call(method: string, path: string, { auth = null, body, slug }: CallOptions) {
  const headers: Record<string, string> = {};
  if (slug) headers['x-zamu-workspace'] = slug;
  if (auth && 'cookie' in auth) headers.cookie = auth.cookie;
  if (auth && 'key' in auth) headers.authorization = `Bearer ${auth.key}`;
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(body);
  }
  const response = await handle(new Request(`${ORIGIN}${path}`, init));
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
  const json: any = text ? JSON.parse(text) : null;
  return { status: response.status, headers: response.headers, body: json };
}

type Result = Awaited<ReturnType<typeof call>>;

function expectProblem(result: Result, status: number, code: string): void {
  expect(result.status, JSON.stringify(result.body)).toBe(status);
  expect(result.body).toMatchObject({ status, code, type: 'about:blank' });
  expect(result.body.requestId).toBe(result.headers.get('x-request-id'));
}

function expectOk(result: Result, status = 200): void {
  expect(result.status, JSON.stringify(result.body)).toBe(status);
}

async function signIn(userId: string, email: string): Promise<string> {
  const context = await core.auth.$context;
  await database.db.insert(schema.account).values({
    accountId: userId,
    providerId: 'credential',
    userId,
    password: await context.password.hash(PASSWORD),
  });
  const result = await core.auth.api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return result.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

type NotificationRow = typeof schema.notification.$inferInsert;

/** Inserts one notification `hoursAgo` hours old; returns its id. */
async function notify(
  world: World,
  values: Omit<NotificationRow, 'workspaceId' | 'createdAt'> & { hoursAgo: number },
): Promise<string> {
  const { hoursAgo, ...rest } = values;
  const [row] = await database.db
    .insert(schema.notification)
    .values({ workspaceId: world.workspaceId, createdAt: new Date(Date.now() - hoursAgo * HOUR), ...rest })
    .returning({ id: schema.notification.id });
  if (!row) throw new Error('notification insert failed');
  return row.id;
}

interface Inbox {
  world: World;
  slug: string;
  projectId: string;
  /** The owner's session. */
  session: Auth;
  /** The member's own key (a person's key). */
  personKey: Auth;
  /** The agent's write key. */
  agentKey: Auth;
  /** The owner's read-only key. */
  readKey: Auth;
  /** Task keys by name. */
  tasks: Record<'a' | 'b' | 'c' | 'd', { id: string; key: string }>;
  /** Notification ids by recipient, newest first; `ownerRead` was read already. */
  ids: {
    owner: [due: string, assigned: string, mention: string];
    ownerRead: string;
    member: [agentFinished: string, assigned: string];
    agent: [mention: string];
  };
}

/** A fresh workspace with notifications for the owner, the member and the agent. */
async function inbox(): Promise<Inbox> {
  const slug = randomWorkspaceSlug('northwind');
  const world = await createWorld(database.db, 'Northwind', { slug });
  const projectKey = randomProjectKey();
  await createProject(core, world.ownerActor, { key: projectKey, name: 'Payments' });
  const project = await projectRow(database.db, world.workspaceId, projectKey);
  const task = async () => {
    const row = await createTaskRow(database.db, project.id, { createdById: world.owner.id });
    return { id: row.id, key: `${projectKey}-${row.number}` };
  };
  const tasks = { a: await task(), b: await task(), c: await task(), d: await task() };

  const owner = world.owner.id;
  const ownerIds = {
    mention: await notify(world, {
      recipientId: owner,
      kind: 'mention',
      taskId: tasks.a.id,
      actorId: world.member.id,
      hoursAgo: 3,
    }),
    assigned: await notify(world, {
      recipientId: owner,
      kind: 'assigned',
      taskId: tasks.b.id,
      actorId: world.agent.id,
      onBehalfOfId: world.member.id,
      hoursAgo: 2,
    }),
    due: await notify(world, {
      recipientId: owner,
      kind: 'due',
      taskId: tasks.c.id,
      onDate: isoDate(0),
      hoursAgo: 1,
    }),
  };
  const ownerRead = await notify(world, {
    recipientId: owner,
    kind: 'review',
    taskId: tasks.d.id,
    actorId: world.member.id,
    statusTo: 'in_review',
    readAt: new Date(Date.now() - HOUR),
    hoursAgo: 4,
  });
  const memberAssigned = await notify(world, {
    recipientId: world.member.id,
    kind: 'assigned',
    taskId: tasks.a.id,
    actorId: owner,
    hoursAgo: 2,
  });
  const memberFinished = await notify(world, {
    recipientId: world.member.id,
    kind: 'agent_finished',
    taskId: tasks.b.id,
    actorId: world.agent.id,
    onBehalfOfId: world.member.id,
    statusTo: 'done',
    hoursAgo: 1,
  });
  const agentMention = await notify(world, {
    recipientId: world.agent.id,
    kind: 'mention',
    taskId: tasks.c.id,
    actorId: owner,
    hoursAgo: 1,
  });

  const writeKey = async (actor: World['memberActor'], ownerId?: string) =>
    (
      await createApiKey(core, actor, {
        name: `key ${crypto.randomUUID().slice(0, 6)}`,
        ...(ownerId ? { ownerId } : {}),
        scope: { projects: 'all', access: 'write' },
      })
    ).key;
  const readKey = (
    await createApiKey(core, world.ownerActor, {
      name: 'read only',
      scope: { projects: 'all', access: 'read' },
    })
  ).key;

  return {
    world,
    slug,
    projectId: project.id,
    session: { cookie: await signIn(owner, world.owner.email) },
    personKey: { key: await writeKey(world.memberActor) },
    agentKey: { key: await writeKey(world.memberActor, world.agent.id) },
    readKey: { key: readKey },
    tasks,
    ids: {
      owner: [ownerIds.due, ownerIds.assigned, ownerIds.mention],
      ownerRead,
      member: [memberFinished, memberAssigned],
      agent: [agentMention],
    },
  };
}

const ids = (result: Result): string[] => result.body.items.map((item: { id: string }) => item.id);

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_web_m9' });
  database.pool.on('error', () => {});
  const auth = createAuth({ db: database.db, secret: SECRET, baseUrl: ORIGIN });
  core = { db: database.db, auth, publicUrl: ORIGIN, timeZone: 'UTC' };
  handle = createApiFetchHandler(core);
}, 60_000);

afterAll(async () => {
  await database?.drop();
});

describe('M9: GET /inbox and GET /inbox/count', () => {
  it("lists a person's session notifications, newest first, with the unread count", async () => {
    const box = await inbox();
    const { slug, session, tasks, world } = box;
    const unread = await call('GET', '/api/v1/inbox', { auth: session, slug });
    expectOk(unread);
    expect(ids(unread)).toEqual(box.ids.owner);
    expect(unread.body).toMatchObject({ unread: 3, nextCursor: null });
    const [due, assigned, mention] = unread.body.items;
    expect(due).toMatchObject({
      kind: 'due',
      readAt: null,
      task: { key: tasks.c.key, archived: false },
      actor: null,
      onDate: isoDate(0),
      groupId: expect.any(String),
    });
    expect(assigned).toMatchObject({
      kind: 'assigned',
      task: { key: tasks.b.key },
      actor: { id: world.agent.id },
      onBehalfOf: { id: world.member.id },
    });
    expect(mention).toMatchObject({
      kind: 'mention',
      task: { key: tasks.a.key },
      actor: { id: world.member.id },
    });

    const all = await call('GET', '/api/v1/inbox?tab=all', { auth: session, slug });
    expectOk(all);
    expect(ids(all)).toEqual([...box.ids.owner, box.ids.ownerRead]);
    expect(all.body.unread).toBe(3);
    expect(all.body.items[3]).toMatchObject({
      kind: 'review',
      statusTo: 'in_review',
      readAt: expect.any(String),
    });

    const count = await call('GET', '/api/v1/inbox/count', { auth: session, slug });
    expectOk(count);
    expect(count.body).toEqual({ unread: 3 });
  });

  it('pages with limit and cursor', async () => {
    const box = await inbox();
    const { slug, session } = box;
    const first = await call('GET', '/api/v1/inbox?tab=all&limit=2', { auth: session, slug });
    expectOk(first);
    expect(ids(first)).toEqual(box.ids.owner.slice(0, 2));
    expect(first.body.nextCursor).toEqual(expect.any(String));
    const cursor = encodeURIComponent(first.body.nextCursor);
    const second = await call('GET', `/api/v1/inbox?tab=all&limit=2&cursor=${cursor}`, {
      auth: session,
      slug,
    });
    expectOk(second);
    expect(ids(second)).toEqual([box.ids.owner[2], box.ids.ownerRead]);
    expect(second.body.nextCursor).toBeNull();
  });

  it("gives a person's key and an agent's key their own Inbox", async () => {
    const box = await inbox();
    const { slug } = box;
    const person = await call('GET', '/api/v1/inbox', { auth: box.personKey, slug });
    expectOk(person);
    expect(ids(person)).toEqual(box.ids.member);
    expect(person.body.items[0]).toMatchObject({ kind: 'agent_finished', statusTo: 'done' });
    expect((await call('GET', '/api/v1/inbox/count', { auth: box.personKey, slug })).body).toEqual({
      unread: 2,
    });

    const agent = await call('GET', '/api/v1/inbox', { auth: box.agentKey, slug });
    expectOk(agent);
    expect(ids(agent)).toEqual(box.ids.agent);
    expect((await call('GET', '/api/v1/inbox/count', { auth: box.agentKey, slug })).body).toEqual({
      unread: 1,
    });
  });

  it('lets a read-only key list and count, and refuses it marking', async () => {
    const box = await inbox();
    const { slug, readKey } = box;
    const list = await call('GET', '/api/v1/inbox', { auth: readKey, slug });
    expectOk(list);
    expect(ids(list)).toEqual(box.ids.owner);
    expectOk(await call('GET', '/api/v1/inbox/count', { auth: readKey, slug }));

    const mark = { ids: [box.ids.owner[0]] };
    expectProblem(
      await call('POST', '/api/v1/inbox/read', { auth: readKey, slug, body: mark }),
      403,
      'FORBIDDEN',
    );
    expectProblem(
      await call('POST', '/api/v1/inbox/unread', { auth: readKey, slug, body: mark }),
      403,
      'FORBIDDEN',
    );
    expectProblem(
      await call('POST', '/api/v1/inbox/read-all', {
        auth: readKey,
        slug,
        body: { before: new Date().toISOString() },
      }),
      403,
      'FORBIDDEN',
    );
    expect((await call('GET', '/api/v1/inbox/count', { auth: box.session, slug })).body).toEqual({
      unread: 3,
    });
  });

  it('answers 401 without credentials and 400 to a bad query', async () => {
    const { slug, session } = await inbox();
    expectProblem(await call('GET', '/api/v1/inbox/count', { slug }), 401, 'UNAUTHORIZED');
    expectProblem(await call('GET', '/api/v1/inbox', { slug }), 401, 'UNAUTHORIZED');
    expectProblem(await call('GET', '/api/v1/inbox?tab=later', { auth: session, slug }), 400, 'BAD_REQUEST');
    expectProblem(await call('GET', '/api/v1/inbox?limit=101', { auth: session, slug }), 400, 'BAD_REQUEST');
  });
});

describe('M9: marking notifications', () => {
  it('marks read and unread for a session, skipping ids that are not the caller’s', async () => {
    const box = await inbox();
    const { slug, session } = box;
    const [due, , mention] = box.ids.owner;
    const someoneElses = box.ids.member[0];

    const read = await call('POST', '/api/v1/inbox/read', {
      auth: session,
      slug,
      body: { ids: [mention, someoneElses, box.ids.ownerRead] },
    });
    expectOk(read);
    expect(read.body).toEqual({ marked: 1, ids: [mention] });
    expect((await call('GET', '/api/v1/inbox/count', { auth: session, slug })).body).toEqual({ unread: 2 });
    expect(ids(await call('GET', '/api/v1/inbox', { auth: session, slug }))).not.toContain(mention);
    // The member's row stays unread.
    expect((await call('GET', '/api/v1/inbox/count', { auth: box.personKey, slug })).body).toEqual({
      unread: 2,
    });

    const again = await call('POST', '/api/v1/inbox/read', { auth: session, slug, body: { ids: [mention] } });
    expect(again.body).toEqual({ marked: 0, ids: [] });

    const unread = await call('POST', '/api/v1/inbox/unread', {
      auth: session,
      slug,
      body: { ids: [mention, due, someoneElses] },
    });
    expectOk(unread);
    expect(unread.body).toEqual({ marked: 1, ids: [mention] });
    expect((await call('GET', '/api/v1/inbox/count', { auth: session, slug })).body).toEqual({ unread: 3 });
  });

  it('marks everything before a moment read, and Undo restores exactly those', async () => {
    const box = await inbox();
    const { slug, session } = box;
    const [due, assigned, mention] = box.ids.owner;
    // The due row (1 hour old) arrived after the page loaded 90 minutes ago, so it stays unread.
    const before = new Date(Date.now() - 1.5 * HOUR).toISOString();
    const all = await call('POST', '/api/v1/inbox/read-all', { auth: session, slug, body: { before } });
    expectOk(all);
    expect(all.body.marked).toBe(2);
    expect([...all.body.ids].sort()).toEqual([assigned, mention].sort());
    expect(ids(await call('GET', '/api/v1/inbox', { auth: session, slug }))).toEqual([due]);

    const undo = await call('POST', '/api/v1/inbox/unread', {
      auth: session,
      slug,
      body: { ids: all.body.ids },
    });
    expect(undo.body.marked).toBe(2);
    expect((await call('GET', '/api/v1/inbox/count', { auth: session, slug })).body).toEqual({ unread: 3 });
  });

  it("marks with a person's key and an agent's key", async () => {
    const box = await inbox();
    const { slug } = box;
    const [finished, assigned] = box.ids.member;
    const read = await call('POST', '/api/v1/inbox/read', {
      auth: box.personKey,
      slug,
      body: { ids: [finished] },
    });
    expectOk(read);
    expect(read.body).toEqual({ marked: 1, ids: [finished] });
    expect(ids(await call('GET', '/api/v1/inbox', { auth: box.personKey, slug }))).toEqual([assigned]);
    const unread = await call('POST', '/api/v1/inbox/unread', {
      auth: box.personKey,
      slug,
      body: { ids: [finished] },
    });
    expect(unread.body).toEqual({ marked: 1, ids: [finished] });

    const [mention] = box.ids.agent;
    const agentRead = await call('POST', '/api/v1/inbox/read', {
      auth: box.agentKey,
      slug,
      body: { ids: [mention, box.ids.owner[0]] },
    });
    expectOk(agentRead);
    expect(agentRead.body).toEqual({ marked: 1, ids: [mention] });
    expect((await call('GET', '/api/v1/inbox/count', { auth: box.agentKey, slug })).body).toEqual({
      unread: 0,
    });
    const agentAll = await call('POST', '/api/v1/inbox/read-all', {
      auth: box.agentKey,
      slug,
      body: { before: new Date().toISOString() },
    });
    expect(agentAll.body).toEqual({ marked: 0, ids: [] });
    // The owner's row the agent named is still unread.
    expect((await call('GET', '/api/v1/inbox/count', { auth: box.session, slug })).body).toEqual({
      unread: 3,
    });
  });

  it('answers 400 to an empty, malformed or oversized id list and a bad moment', async () => {
    const { slug, session } = await inbox();
    const post = (path: string, body: unknown) => call('POST', path, { auth: session, slug, body });
    expectProblem(await post('/api/v1/inbox/read', { ids: [] }), 400, 'BAD_REQUEST');
    expectProblem(await post('/api/v1/inbox/read', { ids: ['nope'] }), 400, 'BAD_REQUEST');
    const many = Array.from({ length: 201 }, () => crypto.randomUUID());
    expectProblem(await post('/api/v1/inbox/unread', { ids: many }), 400, 'BAD_REQUEST');
    expectProblem(await post('/api/v1/inbox/read-all', { before: 'yesterday' }), 400, 'BAD_REQUEST');
    expectProblem(await post('/api/v1/inbox/read-all', {}), 400, 'BAD_REQUEST');
  });
});

describe('M9: the Inbox and the workspace header', () => {
  it("refuses a key sent with another workspace's slug with 403 WORKSPACE_MISMATCH", async () => {
    const box = await inbox();
    const other = await inbox();
    for (const auth of [box.personKey, box.agentKey, box.readKey]) {
      expectProblem(
        await call('GET', '/api/v1/inbox', { auth, slug: other.slug }),
        403,
        'WORKSPACE_MISMATCH',
      );
      expectProblem(
        await call('GET', '/api/v1/inbox/count', { auth, slug: other.slug }),
        403,
        'WORKSPACE_MISMATCH',
      );
      expectProblem(
        await call('POST', '/api/v1/inbox/read', { auth, slug: other.slug, body: { ids: other.ids.owner } }),
        403,
        'WORKSPACE_MISMATCH',
      );
      expectProblem(
        await call('POST', '/api/v1/inbox/read-all', {
          auth,
          slug: other.slug,
          body: { before: new Date().toISOString() },
        }),
        403,
        'WORKSPACE_MISMATCH',
      );
    }
    expect(
      (await call('GET', '/api/v1/inbox/count', { auth: other.session, slug: other.slug })).body,
    ).toEqual({
      unread: 3,
    });
  });

  it('keeps a person in two workspaces to the Inbox the header names', async () => {
    const box = await inbox();
    const otherSlug = randomWorkspaceSlug('globex');
    const other = await createWorld(database.db, 'Globex', { slug: otherSlug });
    await addMember(database.db, other.workspaceId, { id: box.world.owner.id, kind: 'person' });
    const otherKey = randomProjectKey();
    await createProject(core, other.ownerActor, { key: otherKey, name: 'Globex payments' });
    const otherProject = await projectRow(database.db, other.workspaceId, otherKey);
    const otherTask = await createTaskRow(database.db, otherProject.id, { createdById: other.owner.id });
    const there = await notify(other, {
      recipientId: box.world.owner.id,
      kind: 'assigned',
      taskId: otherTask.id,
      actorId: other.owner.id,
      hoursAgo: 0,
    });

    const inGlobex = await call('GET', '/api/v1/inbox', { auth: box.session, slug: otherSlug });
    expectOk(inGlobex);
    expect(ids(inGlobex)).toEqual([there]);
    expect(inGlobex.body.unread).toBe(1);
    const inNorthwind = await call('GET', '/api/v1/inbox', { auth: box.session, slug: box.slug });
    expect(ids(inNorthwind)).toEqual(box.ids.owner);

    // Marking in Northwind skips the Globex row, and read-all there leaves it unread.
    const skipped = await call('POST', '/api/v1/inbox/read', {
      auth: box.session,
      slug: box.slug,
      body: { ids: [there] },
    });
    expect(skipped.body).toEqual({ marked: 0, ids: [] });
    const all = await call('POST', '/api/v1/inbox/read-all', {
      auth: box.session,
      slug: box.slug,
      body: { before: new Date().toISOString() },
    });
    expect([...all.body.ids].sort()).toEqual([...box.ids.owner].sort());
    expect((await call('GET', '/api/v1/inbox/count', { auth: box.session, slug: otherSlug })).body).toEqual({
      unread: 1,
    });
  });
});

describe('M9: the notification switches on /me', () => {
  it('reads all on, and PATCH /me with only notifications changes them for a session', async () => {
    const { slug, session, personKey, agentKey } = await inbox();
    const me = await call('GET', '/api/v1/me', { auth: session, slug });
    expectOk(me);
    expect(me.body.notifications).toEqual(DEFAULT_NOTIFICATION_SETTINGS);

    const off = await call('PATCH', '/api/v1/me', {
      auth: session,
      slug,
      body: { notifications: { mention: false, dates: false } },
    });
    expectOk(off);
    const switched = { ...DEFAULT_NOTIFICATION_SETTINGS, mention: false, dates: false };
    expect(off.body.notifications).toEqual(switched);
    expect(off.body.user.theme).toBe('system');
    expect((await call('GET', '/api/v1/me', { auth: session, slug })).body.notifications).toEqual(switched);

    const on = await call('PATCH', '/api/v1/me', {
      auth: session,
      slug,
      body: { notifications: { mention: true } },
    });
    expectOk(on);
    expect(on.body.notifications).toEqual({ ...switched, mention: true });

    // Both at once still works, and an empty switch set is a bad request.
    const both = await call('PATCH', '/api/v1/me', {
      auth: session,
      slug,
      body: { theme: 'dark', notifications: { dates: true } },
    });
    expectOk(both);
    expect(both.body).toMatchObject({
      user: { theme: 'dark' },
      notifications: DEFAULT_NOTIFICATION_SETTINGS,
    });
    expectProblem(
      await call('PATCH', '/api/v1/me', { auth: session, slug, body: { notifications: {} } }),
      400,
      'BAD_REQUEST',
    );
    expectProblem(
      await call('PATCH', '/api/v1/me', { auth: session, slug, body: { notifications: { mention: 'no' } } }),
      400,
      'BAD_REQUEST',
    );

    // Keys can read their switches but not change them; an agent's are all on.
    expect((await call('GET', '/api/v1/me', { auth: personKey, slug })).body.notifications).toEqual(
      DEFAULT_NOTIFICATION_SETTINGS,
    );
    expect((await call('GET', '/api/v1/me', { auth: agentKey, slug })).body.notifications).toEqual(
      DEFAULT_NOTIFICATION_SETTINGS,
    );
    for (const auth of [personKey, agentKey]) {
      expectProblem(
        await call('PATCH', '/api/v1/me', { auth, slug, body: { notifications: { mention: false } } }),
        403,
        'FORBIDDEN',
      );
    }
  });
});

describe('M9: the OpenAPI document', () => {
  it('lists the five Inbox routes under the inbox tag', async () => {
    const { body } = await call('GET', '/api/v1/openapi.json', { slug: null });
    const routes = [
      ['/api/v1/inbox', 'get'],
      ['/api/v1/inbox/count', 'get'],
      ['/api/v1/inbox/read', 'post'],
      ['/api/v1/inbox/unread', 'post'],
      ['/api/v1/inbox/read-all', 'post'],
    ] as const;
    for (const [path, method] of routes) {
      expect(Object.keys(body.paths[path] ?? {}), path).toEqual([method]);
      const operation = body.paths[path][method];
      expect(operation.tags, path).toEqual(['inbox']);
      expect(Object.keys(operation.responses), path).toContain('200');
    }
    const parameters = body.paths['/api/v1/inbox'].get.parameters.map((p: { name: string }) => p.name);
    expect(parameters.sort()).toEqual(['cursor', 'limit', 'tab']);
    expect(body.paths['/api/v1/inbox/count'].get.parameters ?? []).toEqual([]);
    expect(JSON.stringify(body.paths['/api/v1/me'].patch)).toContain('notifications');
  });
});
