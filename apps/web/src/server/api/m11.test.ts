// M11 through /api/v1 and the server functions: which calls become usage events and what an event
// carries, the x-zamu-usage header, the two ingest routes and the access to the read routes. Every
// case runs against two servers on one database: one with usage analytics on and one with it off,
// which must answer the same and store nothing.
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createORPCClient } from '@orpc/client';
import { RPCLink } from '@orpc/client/fetch';
import { createAuth } from '@zamu/auth';
import { MAX_BROWSER_USAGE_EVENTS, MAX_CLI_COMMAND_REPORTS } from '@zamu/contracts';
import {
  type CoreContext,
  createApiKey,
  createMilestone,
  createProject,
  createTask,
  createUsageRecorder,
  createWave,
  deleteWorkspace,
  listApiKeys,
  putTasksInWave,
} from '@zamu/core';
import { createWorld, randomWorkspaceSlug, type World } from '@zamu/core/testing/fixtures';
import { type UsageEventRow, usageEventsOf } from '@zamu/core/testing/usage';
import { createDb, schema } from '@zamu/db';
import { createTestDatabase, type TestDatabase } from '@zamu/db/test';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { runForRequest } from '../../features/settings/adapter';
import { Route as healthz } from '../../routes/api/healthz';
import { keysOf } from '../usage';
import { PAGE_ROUTES } from '../usage-routes';
import { handleBacklogWebhook, handleRepositoryWebhook } from '../webhooks';
import { type ApiClient, createApiClient, createApiFetchHandler } from './index';

const ORIGIN = 'http://localhost:3000';
const SECRET = 'test-secret-test-secret-test-secret-0123';
const PASSWORD = 'correct horse battery';
const CLI = {
  'user-agent': 'zamu/0.17.0',
  'x-zamu-machine': 'kaggia',
  'x-zamu-branch': 'feat/refunds',
};
const TASK_PAGE = '/w/$workspace/p/$projectKey/$taskKey';

interface Server {
  core: CoreContext;
  handle: (request: Request) => Promise<Response>;
}
type Headers_ = Record<string, string>;

let database: TestDatabase;
let on: Server;
let off: Server;
let world: World;
let other: World;
let slug: string;
let otherSlug: string;
let pay: string;
let task: string;
const errors: unknown[] = [];
const cookies = {} as { owner: string; member: string };
const keys = {} as { agent: string; member: string; scoped: string };

function serverWith(usage: CoreContext['usage']): Server {
  const auth = createAuth({ db: database.db, secret: SECRET, baseUrl: ORIGIN });
  const core: CoreContext = {
    db: database.db,
    auth,
    publicUrl: ORIGIN,
    timeZone: 'UTC',
    encryptionKey: new Uint8Array(32).fill(7),
    ...(usage ? { usage } : {}),
  };
  return { core, handle: createApiFetchHandler(core) };
}

const session = (cookie: string): Headers_ => ({ cookie, 'x-zamu-workspace': slug, origin: ORIGIN });
const key = (value: string): Headers_ => ({ authorization: `Bearer ${value}` });

async function call(server: Server, method: string, path: string, headers: Headers_, body?: unknown) {
  const init: RequestInit = { method, headers };
  if (body !== undefined) {
    init.headers = { ...headers, 'content-type': 'application/json' };
    init.body = JSON.stringify(body);
  }
  const response = await server.handle(new Request(`${ORIGIN}${path}`, init));
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
  const answer: any = text ? JSON.parse(text) : null;
  return { status: response.status, code: answer?.code, usage: response.headers.get('x-zamu-usage'), answer };
}

/** The web app's browser client, as lib/orpc.ts builds it. */
function browser(server: Server, headers: Headers_): ApiClient {
  return createORPCClient(
    new RPCLink({
      url: `${ORIGIN}/api/v1/rpc`,
      headers,
      fetch: (request) => server.handle(new Request(request, { headers: withOrigin(request.headers) })),
    }),
  );
}

function withOrigin(headers: Headers): Headers {
  const all = new Headers(headers);
  all.set('origin', ORIGIN);
  return all;
}

async function stored(workspaceId = world.workspaceId): Promise<UsageEventRow[]> {
  return usageEventsOf(database.db, workspaceId);
}

/**
 * Runs `action` against the server with usage off, which must store nothing in any workspace, then
 * against the one with usage on. Returns the events the second run stored in the workspace.
 */
async function eventsOf(
  action: (server: Server) => Promise<unknown>,
  workspaceId = world.workspaceId,
): Promise<UsageEventRow[]> {
  await on.core.usage?.flush();
  await database.db.delete(schema.usageEvent);
  await action(off);
  await off.core.usage?.flush();
  expect(await database.db.select().from(schema.usageEvent)).toEqual([]);
  await action(on);
  await on.core.usage?.flush();
  const events = await stored(workspaceId);
  // Nothing went to another workspace either.
  expect(await database.db.select().from(schema.usageEvent)).toHaveLength(events.length);
  return events;
}

async function signIn(userId: string, email: string): Promise<string> {
  const context = await on.core.auth.$context;
  await database.db.insert(schema.account).values({
    accountId: userId,
    providerId: 'credential',
    userId,
    password: await context.password.hash(PASSWORD),
  });
  const result = await on.core.auth.api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return result.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_web_m11' });
  database.pool.on('error', () => {});
  on = serverWith(
    createUsageRecorder(database.db, { enabled: true, onError: (error) => errors.push(error) }),
  );
  off = serverWith(createUsageRecorder(database.db, { enabled: false }));

  slug = randomWorkspaceSlug('northwind');
  otherSlug = randomWorkspaceSlug('globex');
  world = await createWorld(database.db, 'Northwind', { slug });
  other = await createWorld(database.db, 'Globex', { slug: otherSlug });
  cookies.owner = await signIn(world.owner.id, world.owner.email);
  cookies.member = await signIn(world.member.id, world.member.email);

  const project = await createProject(on.core, world.ownerActor, { key: 'PAY', name: 'Payments' });
  pay = project.key;
  await createProject(on.core, world.ownerActor, { key: 'OPS', name: 'Operations' });
  task = (await createTask(on.core, world.ownerActor, { project: pay, title: 'Refund ledger' })).key;

  const keyFor = async (ownerId: string, projects: 'all' | string[]) =>
    (
      await createApiKey(on.core, world.ownerActor, {
        name: 'key',
        ownerId,
        scope: { projects, access: 'write' },
      })
    ).key;
  keys.agent = await keyFor(world.agent.id, 'all');
  keys.scoped = await keyFor(world.agent.id, [project.id]);
  keys.member = (
    await createApiKey(on.core, world.memberActor, {
      name: 'mine',
      scope: { projects: 'all', access: 'write' },
    })
  ).key;
}, 60_000);

afterAll(async () => {
  await on?.core.usage?.stop();
  await database?.drop();
  // No case may have failed to record in the background.
  expect(errors).toEqual([]);
});

describe('M11: what a call is recorded as', () => {
  it('records a REST call by the CLI, for an agent and the person it acts for', async () => {
    const events = await eventsOf((server) =>
      call(server, 'GET', `/api/v1/tasks/${task.toLowerCase()}`, { ...key(keys.agent), ...CLI }),
    );
    expect(events).toEqual([
      {
        id: expect.any(String),
        workspaceId: world.workspaceId,
        kind: 'api',
        name: 'tasks.get',
        occurredAt: expect.any(Date),
        actorId: world.agent.id,
        onBehalfOfId: world.member.id,
        client: 'cli',
        clientVersion: '0.17.0',
        route: null,
        projectKey: 'PAY',
        taskKey: task,
        status: 200,
        code: null,
        durationMs: expect.any(Number),
        machine: 'kaggia',
        branch: 'feat/refunds',
        props: { transport: 'rest', method: 'GET' },
      },
    ]);
    expect(events[0]?.durationMs).toBeLessThan(10_000);
  });

  it('records an RPC call by the web app and by Zamu for desktop, with the page it came from', async () => {
    const events = await eventsOf(async (server) => {
      const headers = { ...session(cookies.member), 'x-zamu-route': TASK_PAGE };
      await browser(server, { ...headers, 'x-zamu-client': 'browser' }).tasks.get({ key: task });
      await browser(server, { ...headers, 'x-zamu-client': 'desktop/0.17.0' }).tasks.get({ key: task });
      await browser(server, session(cookies.member)).projects.list();
    });
    const shared = { actorId: world.member.id, onBehalfOfId: null, status: 200, code: null, machine: null };
    expect(events).toMatchObject([
      {
        ...shared,
        name: 'tasks.get',
        client: 'browser',
        clientVersion: null,
        route: TASK_PAGE,
        taskKey: task,
      },
      { ...shared, name: 'tasks.get', client: 'desktop', clientVersion: '0.17.0', route: TASK_PAGE },
      { ...shared, name: 'projects.list', client: 'browser', route: null, projectKey: null, taskKey: null },
    ]);
    expect(events[0]?.props).toEqual({ transport: 'rpc', method: 'POST' });
  });

  it("records the server's own calls while it renders a page as ssr, without a route", async () => {
    const events = await eventsOf(async ({ core }) => {
      const headers = new Headers({ ...session(cookies.member), 'x-zamu-route': TASK_PAGE });
      await createApiClient(
        () => headers,
        () => core,
      ).tasks.get({ key: task });
    });
    expect(events).toMatchObject([{ name: 'tasks.get', client: 'browser', route: null, taskKey: task }]);
    expect(events[0]?.props).toEqual({ transport: 'ssr', method: null });
  });

  it('records a server function with the outcome of its result', async () => {
    const run = (server: Server, headers: Headers_, input: unknown) =>
      runForRequest(
        server.core,
        new Headers(headers),
        (core, actor) => listApiKeys(core, actor, input as { owner: 'me' }),
        { name: 'listApiKeys', input },
      );
    const events = await eventsOf(async (server) => {
      const page = { 'x-zamu-route': '/w/$workspace/settings/my-keys', 'x-zamu-client': 'browser' };
      expect(await run(server, { ...session(cookies.member), ...page }, { owner: 'me' })).toMatchObject({
        ok: true,
      });
      expect(await run(server, session(cookies.member), { owner: 'all' })).toMatchObject({ ok: false });
      expect(await run(server, {}, { owner: 'me' })).toMatchObject({ ok: false });
      await expect(
        runForRequest(
          server.core,
          new Headers({ ...key(keys.agent), ...CLI }),
          async () => {
            throw new Error('broken');
          },
          { name: 'startBacklog', input: { project: 'pay', branch: 'main' } },
        ),
      ).rejects.toThrow('broken');
    });
    expect(events).toMatchObject([
      {
        name: 'fn.listApiKeys',
        actorId: world.member.id,
        onBehalfOfId: null,
        client: 'browser',
        clientVersion: null,
        route: '/w/$workspace/settings/my-keys',
        status: 200,
        code: null,
        durationMs: expect.any(Number),
        props: { transport: 'fn', method: null },
      },
      { name: 'fn.listApiKeys', status: 403, code: 'FORBIDDEN' },
      {
        name: 'fn.startBacklog',
        actorId: world.agent.id,
        onBehalfOfId: world.member.id,
        client: 'cli',
        clientVersion: '0.17.0',
        projectKey: 'PAY',
        machine: 'kaggia',
        status: 500,
        code: 'INTERNAL_SERVER_ERROR',
      },
    ]);
  });

  it('calls a key without the zamu user agent other, whatever it says in x-zamu-client', async () => {
    const events = await eventsOf(async (server) => {
      await call(server, 'GET', '/api/v1/me', { ...key(keys.agent), 'user-agent': 'curl/8.5.0' });
      await call(server, 'GET', '/api/v1/me', { ...key(keys.agent), 'x-zamu-client': 'desktop/0.17.0' });
    });
    expect(events.map(({ client, clientVersion }) => [client, clientVersion])).toEqual([
      ['other', null],
      ['other', null],
    ]);
  });

  it("stores the contract's status of a success", async () => {
    let created = '';
    const events = await eventsOf(async (server) => {
      const body = { project: pay, title: 'Payout banner' };
      created = (await call(server, 'POST', '/api/v1/tasks', key(keys.agent), body)).answer.key;
      const comment = { body: 'Looks right' };
      await call(server, 'POST', `/api/v1/tasks/${created}/comments`, key(keys.agent), comment);
    });
    expect(events).toMatchObject([
      { name: 'tasks.create', status: 201, projectKey: 'PAY', taskKey: null },
      { name: 'comments.create', status: 201, projectKey: 'PAY', taskKey: created },
    ]);
  });
});

describe('M11: refusals', () => {
  it('stores the problem code of a refused call', async () => {
    const milestone = await createMilestone(on.core, world.ownerActor, { project: pay, name: 'Ledger' });
    await createWave(on.core, world.ownerActor, { milestone: milestone.id, name: 'First' });
    const second = await createWave(on.core, world.ownerActor, { milestone: milestone.id, name: 'Second' });
    const [locked, open] = await Promise.all([
      createTask(on.core, world.ownerActor, { project: pay, title: 'Locked' }),
      createTask(on.core, world.ownerActor, { project: pay, title: 'Open item', criteria: ['Balances'] }),
    ]);
    await putTasksInWave(on.core, world.ownerActor, {
      milestone: milestone.id,
      wave: second.id,
      keys: [locked.key],
    });

    const agent = key(keys.agent);
    const events = await eventsOf(async (server) => {
      const patch = (taskKey: string, body: unknown) =>
        call(server, 'PATCH', `/api/v1/tasks/${taskKey}`, agent, body);
      expect(await patch(open.key, { status: 'done' })).toMatchObject({ status: 409, code: 'OPEN_ITEMS' });
      expect(await patch(locked.key, { status: 'in_progress' })).toMatchObject({ code: 'WAVE_LOCKED' });
      expect(await patch(task, { status: 'finished' })).toMatchObject({ status: 400, code: 'BAD_REQUEST' });
      expect(await patch(task, { labels: [], addLabels: ['api'] })).toMatchObject({ status: 400 });
      await call(server, 'GET', '/api/v1/tasks/PAY-999', agent);
      await call(server, 'GET', '/api/v1/tasks?project=OPS', key(keys.scoped));
    });
    expect(events.map(({ name, taskKey, status, code }) => [name, taskKey, status, code])).toEqual([
      ['tasks.update', open.key, 409, 'OPEN_ITEMS'],
      ['tasks.update', locked.key, 409, 'WAVE_LOCKED'],
      ['tasks.update', task, 400, 'BAD_REQUEST'],
      ['tasks.update', task, 400, 'BAD_REQUEST'],
      ['tasks.get', 'PAY-999', 404, 'NOT_FOUND'],
      ['tasks.list', null, 403, 'FORBIDDEN'],
    ]);
  });

  it("records WORKSPACE_MISMATCH in the key's own workspace, for calls and server functions", async () => {
    const headers = { ...key(keys.agent), ...CLI, 'x-zamu-workspace': otherSlug };
    const events = await eventsOf(async (server) => {
      expect(await call(server, 'GET', `/api/v1/tasks/${task}`, headers)).toMatchObject({
        status: 403,
        code: 'WORKSPACE_MISMATCH',
      });
      await runForRequest(server.core, new Headers(headers), async () => 'unreachable', {
        name: 'leaveWorkspace',
      });
    });
    const shared = {
      workspaceId: world.workspaceId,
      actorId: world.agent.id,
      onBehalfOfId: world.member.id,
      status: 403,
      code: 'WORKSPACE_MISMATCH',
      client: 'cli',
      machine: 'kaggia',
    };
    expect(events).toMatchObject([
      { ...shared, name: 'tasks.get', taskKey: task },
      { ...shared, name: 'fn.leaveWorkspace' },
    ]);
    expect(await stored(other.workspaceId)).toEqual([]);
  });
});

describe('M11: what is not recorded', () => {
  it('records nothing without a known caller', async () => {
    const events = await eventsOf(async (server) => {
      const me = (headers: Headers_) => call(server, 'GET', '/api/v1/me', headers);
      expect((await me({})).status).toBe(401);
      expect((await me(key('zamu_live_unknown'))).status).toBe(401);
      // Signed in, but no workspace owns the event.
      expect((await me({ ...session(cookies.member), 'x-zamu-workspace': otherSlug })).code).toBe(
        'NOT_A_MEMBER',
      );
    });
    expect(events).toEqual([]);
  });

  it('records nothing for the OpenAPI document, unknown paths, auth, health, webhooks and ingest', async () => {
    vi.stubEnv('DATABASE_URL', database.url);
    vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const events = await eventsOf(async (server) => {
        const agent = key(keys.agent);
        expect((await call(server, 'GET', '/api/v1/openapi.json', agent)).status).toBe(200);
        expect((await call(server, 'GET', '/api/v1/nothing', agent)).status).toBe(404);
        const auth = await server.core.auth.handler(
          new Request(`${ORIGIN}/api/auth/get-session`, { headers: session(cookies.member) }),
        );
        expect(auth.status).toBe(200);
        const hook = () =>
          new Request(`${ORIGIN}/api/webhooks/x`, { method: 'POST', headers: agent, body: '{}' });
        const webhookId = crypto.randomUUID();
        expect((await handleBacklogWebhook(server.core, hook(), webhookId)).status).toBeGreaterThan(200);
        expect((await handleRepositoryWebhook(server.core, hook(), webhookId)).status).toBeGreaterThan(200);
        const handlers = healthz.options.server?.handlers as Record<string, () => Promise<Response>>;
        expect((await handlers.GET?.())?.status).toBe(200);
      });
      expect(events).toEqual([]);

      // The ingest routes store what they were sent and no api event of their own, refused or not.
      const ingest = await eventsOf(async (server) => {
        await call(server, 'POST', '/api/v1/usage/cli', key(keys.agent), { reports: [report()] });
        await call(server, 'POST', '/api/v1/usage/cli', key(keys.agent), { reports: [] });
        await call(server, 'POST', '/api/v1/usage/events', session(cookies.member), { events: [view()] });
        await call(server, 'POST', '/api/v1/usage/events', key(keys.agent), { events: [view()] });
      });
      expect(ingest.map(({ kind }) => kind).sort()).toEqual(['cli', 'view']);
    } finally {
      vi.unstubAllEnvs();
      vi.restoreAllMocks();
    }
  });

  it("drops the event of the call that deletes its workspace, and keeps the others'", async () => {
    const doomed = async () => createWorld(database.db, 'Doomed', { slug: randomWorkspaceSlug('doomed') });
    const events = await eventsOf(async (server) => {
      const target = await doomed();
      const [row] = await database.db.query.organization.findMany({ where: { id: target.workspaceId } });
      const ownerKey = await createApiKey(on.core, target.ownerActor, {
        name: 'owner',
        scope: { projects: 'all', access: 'write' },
      });
      await call(server, 'GET', '/api/v1/me', key(keys.agent));
      await runForRequest(
        server.core,
        new Headers(key(ownerKey.key)),
        (core) => deleteWorkspace(core, target.ownerActor, { confirmSlug: row?.slug ?? '' }),
        { name: 'deleteWorkspace' },
      );
    });
    expect(events.map(({ name }) => name)).toEqual(['me.get']);
  });
});

describe('M11: the keys and the page of an event', () => {
  it('reads the project and the task a call names', () => {
    const none = { projectKey: null, taskKey: null };
    expect(keysOf({ project: 'pay' })).toEqual({ projectKey: 'PAY', taskKey: null });
    expect(keysOf({ key: 'pay-12' })).toEqual({ projectKey: 'PAY', taskKey: 'PAY-12' });
    expect(keysOf({ key: 'PAY-786.1', project: 'PAY' })).toEqual({ projectKey: 'PAY', taskKey: 'PAY-786.1' });
    // A project's own key, as projects.create and the Backlog.md setup send it.
    expect(keysOf({ key: 'PAY', name: 'Payments' })).toEqual({ projectKey: 'PAY', taskKey: null });
    // A rename: the call names the project as it is.
    expect(keysOf({ project: 'PAY', key: 'ACQ' })).toEqual({ projectKey: 'PAY', taskKey: null });
    // A Backlog.md id in the project it is looked up in.
    expect(keysOf({ key: 'BACK-7', project: 'PAY' })).toEqual({ projectKey: 'PAY', taskKey: null });
    // Several tasks: the project they share, and the task only when it is one.
    expect(keysOf({ keys: ['PAY-1', 'pay-1'] })).toEqual({ projectKey: 'PAY', taskKey: 'PAY-1' });
    expect(keysOf({ keys: ['PAY-1', 'PAY-2'] })).toEqual({ projectKey: 'PAY', taskKey: null });
    expect(keysOf({ keys: ['PAY-1', 'OPS-2'] })).toEqual(none);
    expect(keysOf({ project: ['PAY', 'OPS'] })).toEqual(none);
    expect(keysOf({ project: ['PAY'] })).toEqual({ projectKey: 'PAY', taskKey: null });
    // Anything that is not a key stays out.
    for (const input of [undefined, null, 'PAY-1', 7, {}, { key: 'Refund the customer' }, { key: {} }]) {
      expect(keysOf(input)).toEqual(none);
    }
    expect(keysOf({ project: 'https://zamu.example.com/w/acme', q: 'PAY-1' })).toEqual(none);
  });

  it("keeps x-zamu-route only when it is one of the app's page patterns", async () => {
    const sent = [
      TASK_PAGE,
      '/w/$workspace/',
      '/w/acme/p/PAY/PAY-1',
      '/w/$workspace/inbox?q=refund',
      '/w/$workspace',
      '/w/$workspace/reports',
      'https://zamu.example.com/w/acme',
      '/api/v1/$',
    ];
    const events = await eventsOf(async (server) => {
      for (const route of sent) {
        await call(server, 'GET', '/api/v1/me', { ...session(cookies.member), 'x-zamu-route': route });
      }
    });
    expect(events.map(({ route }) => route)).toEqual([TASK_PAGE, '/w/$workspace/', ...Array(6).fill(null)]);
  });

  it('holds nothing a person wrote', async () => {
    const words = ['Confidential', 'refund-secret', 'https://', 'workspace=', '?'];
    const events = await eventsOf(async (server) => {
      const headers = { ...key(keys.agent), ...CLI, 'x-zamu-route': '/w/x?q=refund-secret' };
      const body = {
        project: pay,
        title: 'Confidential refund-secret',
        description: 'https://example.com/?a=b',
      };
      const created = await call(server, 'POST', '/api/v1/tasks', headers, body);
      const comment = { body: 'Confidential refund-secret https://example.com' };
      await call(server, 'POST', `/api/v1/tasks/${created.answer.key}/comments`, headers, comment);
      await call(server, 'GET', '/api/v1/tasks?q=refund-secret&project=PAY', headers);
      await call(server, 'POST', '/api/v1/projects', headers, { key: 'Confidential refund', name: 'x' });
    });
    expect(events).toHaveLength(4);
    for (const word of words) expect(JSON.stringify(events)).not.toContain(word);
  });
});

describe('M11: x-zamu-usage and me', () => {
  it('is on every /api/v1 answer while the switch is on, and on none while it is off', async () => {
    const requests: [string, string, Headers_, number][] = [
      ['GET', '/api/v1/me', key(keys.agent), 200],
      ['GET', '/api/v1/me', {}, 401],
      ['GET', '/api/v1/tasks/PAY-999', key(keys.agent), 404],
      ['GET', '/api/v1/nothing', {}, 404],
      ['GET', '/api/v1/openapi.json', {}, 200],
      ['POST', '/api/v1/tasks', { cookie: cookies.member, origin: 'https://evil.example' }, 403],
    ];
    for (const [method, path, headers, status] of requests) {
      const body = method === 'POST' ? {} : undefined;
      expect(await call(on, method, path, headers, body), path).toMatchObject({ status, usage: 'on' });
      expect(await call(off, method, path, headers, body), path).toMatchObject({ status, usage: null });
    }
    const ingest = { reports: [report()] };
    expect(await call(on, 'POST', '/api/v1/usage/cli', key(keys.agent), ingest)).toMatchObject({
      usage: 'on',
    });
  });

  it('tells the web app whether to collect', async () => {
    const me = async (server: Server) =>
      (await call(server, 'GET', '/api/v1/me', session(cookies.member))).answer.usageAnalytics;
    expect(await me(on)).toBe(true);
    expect(await me(off)).toBe(false);
  });
});

describe('M11: writing', () => {
  it('writes after the response, several calls in one insert', async () => {
    await on.core.usage?.flush();
    await database.db.delete(schema.usageEvent);
    const insert = vi.spyOn(database.db, 'insert');
    try {
      for (let i = 0; i < 5; i++) {
        expect((await call(on, 'GET', `/api/v1/tasks/${task}`, key(keys.agent))).status).toBe(200);
      }
      expect(await stored()).toEqual([]);
      const writes = () =>
        (insert.mock.calls as unknown[][]).filter(([table]) => table === schema.usageEvent).length;
      expect(writes()).toBe(0);
      await on.core.usage?.flush();
      expect(await stored()).toHaveLength(5);
      expect(writes()).toBe(1);
    } finally {
      insert.mockRestore();
    }
  });

  it('answers as usual when the events cannot be written, and reports the failure', async () => {
    // A database that is gone, for the recorder only.
    const gone = createDb(database.url);
    await gone.pool.end();
    const failures: unknown[] = [];
    const usage = createUsageRecorder(gone.db, { enabled: true, onError: (error) => failures.push(error) });
    const server = serverWith(usage);
    expect(await call(server, 'GET', `/api/v1/tasks/${task}`, key(keys.agent))).toMatchObject({
      status: 200,
      usage: 'on',
    });
    await usage.flush();
    expect(failures).toHaveLength(1);
    expect((await call(server, 'GET', `/api/v1/tasks/${task}`, key(keys.agent))).status).toBe(200);
    await usage.stop();
  });

  it('answers as usual when the recorder itself throws', async () => {
    const logged = vi.spyOn(console, 'error').mockImplementation(() => {});
    try {
      const server = serverWith({
        enabled: true,
        record: () => {
          throw new Error('recorder broke');
        },
        flush: async () => {},
        stop: async () => {},
      });
      expect((await call(server, 'GET', `/api/v1/tasks/${task}`, key(keys.agent))).status).toBe(200);
      expect((await call(server, 'GET', '/api/v1/tasks/PAY-999', key(keys.agent))).status).toBe(404);
      expect(logged).toHaveBeenCalledTimes(2);
    } finally {
      logged.mockRestore();
    }
  });
});

function report(values: Record<string, unknown> = {}) {
  return {
    command: 'tasks update',
    flags: ['--status'],
    task,
    exitCode: 1,
    code: 'OPEN_ITEMS',
    durationMs: 412,
    attempts: 1,
    queued: false,
    timedOut: false,
    at: new Date().toISOString(),
    version: '0.17.0',
    machine: 'kaggia',
    branch: 'feat/refunds',
    ...values,
  };
}

function view(values: Record<string, unknown> = {}) {
  return {
    kind: 'view',
    name: TASK_PAGE,
    at: new Date().toISOString(),
    project: pay,
    task,
    durationMs: 120,
    visibleMs: 4_000,
    ...values,
  };
}

describe('M11: POST /usage/cli and /usage/events', () => {
  it('stores up to 100 command reports as events of the key', async () => {
    const reports = Array.from({ length: MAX_CLI_COMMAND_REPORTS }, () => report());
    const events = await eventsOf(async (server) => {
      const sent = await call(server, 'POST', '/api/v1/usage/cli', key(keys.scoped), { reports });
      expect(sent).toMatchObject({ status: 204, answer: null });
      const tooMany = { reports: [...reports, report()] };
      expect(await call(server, 'POST', '/api/v1/usage/cli', key(keys.agent), tooMany)).toMatchObject({
        status: 400,
      });
      // The routes take one kind of caller each.
      expect(
        await call(server, 'POST', '/api/v1/usage/cli', session(cookies.member), { reports }),
      ).toMatchObject({
        status: 403,
      });
    });
    expect(events).toHaveLength(MAX_CLI_COMMAND_REPORTS);
    expect(events[0]).toMatchObject({
      kind: 'cli',
      name: 'tasks update',
      actorId: world.agent.id,
      onBehalfOfId: world.member.id,
      client: 'cli',
      clientVersion: '0.17.0',
      taskKey: task,
      status: 1,
      code: 'OPEN_ITEMS',
      machine: 'kaggia',
      props: { flags: ['--status'], attempts: 1, queued: false, timedOut: false },
    });
  });

  it('stores up to 50 browser events of a signed-in person, with the page patterns it knows', async () => {
    const path = '/api/v1/usage/events';
    const events = await eventsOf(async (server) => {
      const headers = { ...session(cookies.member), 'x-zamu-client': 'desktop/0.17.0' };
      const ui = { kind: 'ui', name: 'home.tab', value: 'everyone', at: new Date().toISOString() };
      const batch = [
        view(),
        view({ name: '/w/$workspace/reports' }),
        { ...ui, route: '/w/$workspace/' },
        { ...ui, route: '/w/acme/' },
      ];
      expect(await call(server, 'POST', path, headers, { events: batch })).toMatchObject({
        status: 204,
        answer: null,
      });
      const full = Array.from({ length: MAX_BROWSER_USAGE_EVENTS }, () => view());
      expect(await call(server, 'POST', path, session(cookies.member), { events: full })).toMatchObject({
        status: 204,
      });
      for (const refused of [
        { events: [...full, view()] },
        { events: [{ ...ui, name: 'home.open' }] },
        { events: [{ ...ui, value: 'Confidential' }] },
      ]) {
        expect(await call(server, 'POST', path, headers, refused)).toMatchObject({ status: 400 });
      }
      expect(await call(server, 'POST', path, key(keys.member), { events: full })).toMatchObject({
        status: 403,
      });
    });
    expect(events).toHaveLength(3 + MAX_BROWSER_USAGE_EVENTS);
    const desktop = events.filter(({ client }) => client === 'desktop');
    expect(desktop).toHaveLength(3);
    expect(desktop).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ kind: 'view', name: TASK_PAGE, clientVersion: '0.17.0', durationMs: 120 }),
        expect.objectContaining({ kind: 'ui', route: '/w/$workspace/', props: { value: 'everyone' } }),
        expect.objectContaining({ kind: 'ui', route: null, props: { value: 'everyone' } }),
      ]),
    );
    expect(events.filter(({ client }) => client === 'browser')).toHaveLength(MAX_BROWSER_USAGE_EVENTS);
  });
});

describe('M11: the read routes', () => {
  it('exports the events to an owner, and refuses with USAGE_OFF when off', async () => {
    await eventsOf((server) => call(server, 'GET', `/api/v1/tasks/${task}`, key(keys.agent)));
    const list = await call(on, 'GET', '/api/v1/usage/events?kind=api&limit=1', session(cookies.owner));
    expect(list).toMatchObject({ status: 200 });
    expect(list.answer.items).toMatchObject([{ name: 'tasks.get', task, actorId: world.agent.id }]);

    for (const path of ['/api/v1/usage/events', '/api/v1/usage/summary']) {
      expect(await call(off, 'GET', path, session(cookies.owner))).toMatchObject({
        status: 409,
        code: 'USAGE_OFF',
      });
    }
  });

  it('summarises with the page patterns of the app, and reports the life cycle on or off', async () => {
    await eventsOf((server) =>
      call(server, 'POST', '/api/v1/usage/events', session(cookies.member), { events: [view()] }),
    );
    const summary = await call(on, 'GET', '/api/v1/usage/summary', session(cookies.owner));
    expect(summary.status, JSON.stringify(summary.answer)).toBe(200);
    expect(summary.answer.screens.byViews).toMatchObject([{ route: TASK_PAGE, views: 1 }]);
    expect([...summary.answer.screens.unused].sort()).toEqual(
      [...PAGE_ROUTES].filter((route) => route !== TASK_PAGE).sort(),
    );
    for (const server of [on, off]) {
      const report = await call(server, 'GET', '/api/v1/usage/lifecycle?project=PAY', session(cookies.owner));
      expect(report.status, JSON.stringify(report.answer)).toBe(200);
      expect(report.answer.items.map((item: { key: string }) => item.key)).toContain(task);
    }
  });

  it('is closed to members, their agents and project keys, on or off', async () => {
    for (const server of [on, off]) {
      for (const path of ['events', 'lifecycle', 'summary']) {
        for (const headers of [
          session(cookies.member),
          key(keys.member),
          key(keys.agent),
          key(keys.scoped),
        ]) {
          const result = await call(server, 'GET', `/api/v1/usage/${path}`, headers);
          expect(result, path).toMatchObject({ status: 403, code: 'FORBIDDEN' });
        }
      }
    }
  });
});

describe('M11: server functions', () => {
  it('names every server function that acts in a workspace after itself', () => {
    const features = ['settings', 'connections', 'workspaces', 'backlog'];
    const unnamed: string[] = [];
    let named = 0;
    for (const feature of features) {
      const file = fileURLToPath(new URL(`../../features/${feature}/server.ts`, import.meta.url));
      const [, ...blocks] = readFileSync(file, 'utf8').split(/^export const /m);
      for (const block of blocks) {
        const fn = /^(\w+)Fn = createServerFn/.exec(block)?.[1];
        if (!fn) continue;
        const name =
          /\b(?:run|runInWorkspace)\(\s*'(\w+)'/.exec(block)?.[1] ?? /\{ name: '(\w+)' \}/.exec(block)?.[1];
        if (name === undefined) unnamed.push(fn);
        else {
          expect(name).toBe(fn);
          named++;
        }
      }
    }
    expect(named).toBe(35);
    // These act for a person outside any workspace, and every event belongs to one.
    expect(unnamed).toEqual(['listMyWorkspaces', 'suggestWorkspaceSlug', 'createWorkspace']);
  });
});
