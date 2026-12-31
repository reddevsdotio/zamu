// M10 through /api/v1: POST /tasks/batch (who may call it, the 201, and how each kind of refusal
// names the entry and the field), the `text` and `drift` parameters of GET /tasks, and Home's drift
// group. Fresh data in a throwaway database: the Northwind workspace with a native project, another
// project for the scoped key, and a mirrored project.
import { createAuth } from '@zamu/auth';
import {
  type CoreContext,
  createApiKey,
  createMilestone,
  createProject,
  createTask,
  createWave,
} from '@zamu/core';
import { createMirroredProject, type MirroredProject } from '@zamu/core/testing/backlog';
import { createWorld, randomWorkspaceSlug, type World } from '@zamu/core/testing/fixtures';
import { schema } from '@zamu/db';
import { createTestDatabase, type TestDatabase } from '@zamu/db/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFetchHandler } from './index';

const ORIGIN = 'http://localhost:3000';
const SECRET = 'test-secret-test-secret-test-secret-0123';
const PASSWORD = 'correct horse battery';

let database: TestDatabase;
let core: CoreContext;
let handle: (request: Request) => Promise<Response>;
let world: World;
let slug: string;
/** Native project with milestones. */
let pay: string;
let mirror: MirroredProject;
const cookies = {} as { member: string };
const keys = {} as { agent: string; read: string; scoped: string };

type Auth = { cookie: string } | { key: string } | null;

async function call(method: string, path: string, options: { auth?: Auth; body?: unknown } = {}) {
  const headers: Record<string, string> = { 'x-zamu-workspace': slug };
  const { auth = null } = options;
  if (auth && 'cookie' in auth) headers.cookie = auth.cookie;
  if (auth && 'key' in auth) headers.authorization = `Bearer ${auth.key}`;
  const init: RequestInit = { method, headers };
  if (options.body !== undefined) {
    headers['content-type'] = 'application/json';
    init.body = JSON.stringify(options.body);
  }
  const response = await handle(new Request(`${ORIGIN}${path}`, init));
  const text = await response.text();
  // biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
  const body: any = text ? JSON.parse(text) : null;
  return { status: response.status, headers: response.headers, body };
}

const member = (): Auth => ({ cookie: cookies.member });
const agent = (): Auth => ({ key: keys.agent });
const readOnly = (): Auth => ({ key: keys.read });
const scoped = (): Auth => ({ key: keys.scoped });

function expectProblem(result: Awaited<ReturnType<typeof call>>, status: number, code: string): void {
  expect(result.status, JSON.stringify(result.body)).toBe(status);
  expect(result.body).toMatchObject({ status, code, type: 'about:blank' });
  expect(result.body.requestId).toBe(result.headers.get('x-request-id'));
}

function expectOk(result: Awaited<ReturnType<typeof call>>, status = 200): void {
  expect(result.status, JSON.stringify(result.body)).toBe(status);
}

async function withPassword(userId: string): Promise<void> {
  const context = await core.auth.$context;
  await database.db.insert(schema.account).values({
    accountId: userId,
    providerId: 'credential',
    userId,
    password: await context.password.hash(PASSWORD),
  });
}

async function signIn(email: string): Promise<string> {
  const result = await core.auth.api.signInEmail({
    body: { email, password: PASSWORD },
    returnHeaders: true,
  });
  return result.headers
    .getSetCookie()
    .map((c) => c.split(';')[0])
    .join('; ');
}

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_web_m10' });
  database.pool.on('error', () => {});
  const auth = createAuth({ db: database.db, secret: SECRET, baseUrl: ORIGIN });
  core = { db: database.db, auth, publicUrl: ORIGIN, timeZone: 'UTC' };
  handle = createApiFetchHandler(core);

  slug = randomWorkspaceSlug('northwind');
  world = await createWorld(database.db, 'Northwind', { slug });
  await withPassword(world.member.id);
  cookies.member = await signIn(world.member.email);

  pay = (await createProject(core, world.ownerActor, { key: 'PAY', name: 'Payments' })).key;
  const opsProject = await createProject(core, world.ownerActor, { key: 'OPS', name: 'Operations' });
  mirror = await createMirroredProject(database.db, world, { key: 'BACK' });

  keys.agent = (
    await createApiKey(core, world.ownerActor, {
      name: 'claude-dev',
      ownerId: world.agent.id,
      scope: { projects: 'all', access: 'write' },
    })
  ).key;
  keys.read = (
    await createApiKey(core, world.ownerActor, {
      name: 'read only',
      scope: { projects: 'all', access: 'read' },
    })
  ).key;
  keys.scoped = (
    await createApiKey(core, world.ownerActor, {
      name: 'ops only',
      ownerId: world.agent.id,
      scope: { projects: [opsProject.id], access: 'write' },
    })
  ).key;
}, 60_000);

afterAll(async () => {
  await database?.drop();
});

describe('M10: POST /tasks/batch', () => {
  const batch = (tasks: unknown, auth: Auth = agent(), project = pay) =>
    call('POST', '/api/v1/tasks/batch', { auth, body: { project, tasks } });
  const titles = async () => {
    const list = await call('GET', `/api/v1/tasks?project=${pay}&limit=100`, { auth: member() });
    return list.body.items.map((item: { title: string }) => item.title);
  };

  it('creates the tasks of a file and answers with their keys, in file order', async () => {
    const result = await batch([
      { title: 'Ledger table', parent: 'ledger', blockedBy: ['entries'] },
      { ref: 'ledger', title: 'Ledger', labels: ['api'], criteria: ['Balances match'] },
      { ref: 'entries', title: 'Entries', parent: 'ledger' },
    ]);
    expectOk(result, 201);
    expect(result.body).toEqual({
      tasks: [
        { ref: null, key: 'PAY-1', title: 'Ledger table' },
        { ref: 'ledger', key: 'PAY-2', title: 'Ledger' },
        { ref: 'entries', key: 'PAY-3', title: 'Entries' },
      ],
    });
    const first = await call('GET', '/api/v1/tasks/PAY-1', { auth: member() });
    expect(first.body).toMatchObject({ parent: { key: 'PAY-2' }, blockedBy: [{ key: 'PAY-3' }] });
    const activity = await call('GET', '/api/v1/tasks/PAY-1/activity', { auth: member() });
    expect(activity.body.items).toMatchObject([
      { type: 'task.created', actor: { id: world.agent.id }, onBehalfOf: { id: world.member.id } },
    ]);
    // A session may create too.
    expectOk(await batch([{ title: 'By a person' }], member()), 201);
  });

  it('answers 400 for an entry of the wrong shape and 422 for one that refers to nothing', async () => {
    const before = await titles();
    const shape = await batch([{ title: 'Fine' }, { title: 'Typo', asignee: 'me' }, { title: '' }]);
    expectProblem(shape, 400, 'BAD_REQUEST');
    expect(shape.body.issues.map((issue: { path: string }) => issue.path)).toEqual([
      'tasks[1]',
      'tasks[2].title',
    ]);

    const refs = await batch([
      { ref: 'a', title: 'A' },
      { title: 'B', parent: 'b' },
      { title: 'C', blockedBy: ['c'] },
    ]);
    expectProblem(refs, 422, 'UNPROCESSABLE_CONTENT');
    expect(refs.body.issues).toEqual([
      {
        path: 'tasks[1].parent',
        message: 'No task in the file has the ref b, and it is not a task key',
      },
      {
        path: 'tasks[2].blockedBy',
        message: 'No task in the file has the ref c, and it is not a task key',
      },
    ]);

    const missing = await batch([{ title: 'A' }, { title: 'B', parent: 'PAY-999' }]);
    expectProblem(missing, 422, 'UNPROCESSABLE_CONTENT');
    expect(missing.body).toMatchObject({
      detail: 'tasks[1].parent: Task PAY-999 not found',
      issues: [{ path: 'tasks[1].parent', message: 'Task PAY-999 not found' }],
    });
    expectProblem(await batch([]), 400, 'BAD_REQUEST');
    expect(await titles()).toEqual(before);
  });

  it('keeps the codes of single creates, with the entry in the path', async () => {
    const before = await titles();
    const milestone = await createMilestone(core, world.ownerActor, { project: pay, name: 'Payouts v2' });
    await createWave(core, world.ownerActor, { milestone: milestone.id, name: 'Ledger' });
    await createWave(core, world.ownerActor, { milestone: milestone.id, name: 'Screens' });
    const started = [{ title: 'Started', milestone: 'Payouts v2', wave: 2, status: 'in_progress' }];
    const locked = await batch(started);
    expectProblem(locked, 409, 'WAVE_LOCKED');
    expect(locked.body).toMatchObject({
      waveLock: { wave: { number: 2, name: 'Screens' }, waitsFor: { number: 1, name: 'Ledger' } },
      issues: [{ path: 'tasks[0].status' }],
      hint: 'zamu milestones show "Payouts v2" --project PAY',
    });

    const deep = await batch([{ title: 'Too deep', parent: 'PAY-1' }]);
    expectProblem(deep, 409, 'SUBTASK_DEPTH');
    expect(deep.body.issues).toEqual([{ path: 'tasks[0].parent', message: 'PAY-1 is a subtask' }]);

    const mirrored = await batch([{ title: 'New' }], agent(), mirror.project.key);
    expectProblem(mirrored, 409, 'TASK_MIRRORED');
    expect(mirrored.body.hint).toBe('backlog task create New');
    expect(await titles()).toEqual(before);
    expectOk(await batch(started, member()), 201);
  });

  it('needs a key that may write to the project', async () => {
    const tasks = [{ title: 'No' }];
    expectProblem(await batch(tasks, null), 401, 'UNAUTHORIZED');
    expectProblem(await batch(tasks, readOnly()), 403, 'FORBIDDEN');
    expectProblem(await batch(tasks, scoped()), 403, 'FORBIDDEN');
    expectProblem(await batch(tasks, agent(), 'NOPE'), 404, 'NOT_FOUND');
  });
});

describe('M10: search, drift and Home', () => {
  it('filters GET /tasks by text and drift, and shows drift on rows and on Home', async () => {
    const task = await createTask(core, world.memberActor, {
      project: pay,
      title: 'Retry webhooks',
      description: 'The bank answers 409 for repeated_ids',
      assignee: 'me',
      status: 'in_progress',
    });
    await database.db
      .insert(schema.taskItem)
      .values({ taskId: task.id, kind: 'criterion', position: 1, text: 'Done', state: 'checked' });
    const keysOf = async (query: string) => {
      const list = await call('GET', `/api/v1/tasks?${query}`, { auth: readOnly() });
      expectOk(list);
      return list.body.items.map((item: { key: string }) => item.key);
    };
    expect(await keysOf('text=repeated_ids')).toEqual([task.key]);
    expect(await keysOf('q=repeated_ids')).toEqual([]);
    expect(await keysOf('project=PAY&drift=any')).toEqual([task.key]);
    expect(await keysOf('drift[]=quiet&drift[]=started')).toEqual([]);
    expectProblem(await call('GET', '/api/v1/tasks?text=a', { auth: member() }), 400, 'BAD_REQUEST');
    expectProblem(await call('GET', '/api/v1/tasks?drift=late', { auth: member() }), 400, 'BAD_REQUEST');

    const list = await call('GET', '/api/v1/tasks?drift=settled', { auth: member() });
    expect(list.body.items[0].drift).toEqual({ kind: 'settled', since: null });
    const home = await call('GET', '/api/v1/home?tab=mine', { auth: member() });
    expectOk(home);
    const group = home.body.groups.find((item: { key: string }) => item.key === 'drift');
    expect(group).toMatchObject({
      total: 1,
      items: [{ task: { key: task.key }, reason: { kind: 'drift', drift: 'settled', since: null } }],
    });
    expect(home.body.counts.mine).toBe(0);
  });
});
