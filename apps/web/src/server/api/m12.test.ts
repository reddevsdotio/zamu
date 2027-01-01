// M12 through /api/v1: the priority level of a project in GET /projects and GET /projects/{project},
// PATCH and POST by an owner and an admin, and the 403 for a member's session, a member's key and an
// agent's key, with the stored rows read back to show that nothing of a refused request was saved.
import { createAuth } from '@zamu/auth';
import { type CoreContext, createApiKey, createProject } from '@zamu/core';
import {
  addMember,
  createUser,
  createWorld,
  projectRow,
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
const REFUSAL = "Only owners and admins set a project's priority";

type Auth = { cookie: string } | { key: string } | null;

let database: TestDatabase;
let core: CoreContext;
let handle: (request: Request) => Promise<Response>;
let world: World;
let slug: string;
const auths = {} as Record<
  'owner' | 'admin' | 'ownerKey' | 'ownerReadKey' | 'member' | 'memberKey' | 'agentKey' | 'scopedKey',
  Auth
>;

async function call(method: string, path: string, auth: Auth, body?: unknown) {
  const headers: Record<string, string> = { 'x-zamu-workspace': slug };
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
  const answer: any = text ? JSON.parse(text) : null;
  return { status: response.status, body: answer };
}

const rowOf = (key: string) => projectRow(database.db, world.workspaceId, key);

async function signIn(user: { id: string; email: string }): Promise<Auth> {
  const context = await core.auth.$context;
  await database.db.insert(schema.account).values({
    accountId: user.id,
    providerId: 'credential',
    userId: user.id,
    password: await context.password.hash(PASSWORD),
  });
  const result = await core.auth.api.signInEmail({
    body: { email: user.email, password: PASSWORD },
    returnHeaders: true,
  });
  const cookies = result.headers.getSetCookie().map((cookie) => cookie.split(';')[0]);
  return { cookie: cookies.join('; ') };
}

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_web_m12' });
  const auth = createAuth({ db: database.db, secret: SECRET, baseUrl: ORIGIN });
  core = { db: database.db, auth, publicUrl: ORIGIN, timeZone: 'UTC' };
  handle = createApiFetchHandler(core);

  slug = randomWorkspaceSlug('northwind');
  world = await createWorld(database.db, 'Northwind', { slug });
  const ada = await createUser(database.db, { name: 'Ada Admin' });
  await addMember(database.db, world.workspaceId, ada, 'admin');
  auths.owner = await signIn(world.owner);
  auths.admin = await signIn(ada);
  auths.member = await signIn(world.member);

  await createProject(core, world.ownerActor, { key: 'PAY', name: 'Payments' });
  const ops = await createProject(core, world.ownerActor, { key: 'OPS', name: 'Operations' });

  const all = { projects: 'all' as const, access: 'write' as const };
  const keyFor = async (actor: World['ownerActor'], input: Parameters<typeof createApiKey>[2]) => ({
    key: (await createApiKey(core, actor, input)).key,
  });
  auths.ownerKey = await keyFor(world.ownerActor, { name: 'owner', scope: all });
  auths.ownerReadKey = await keyFor(world.ownerActor, {
    name: 'owner, read only',
    scope: { projects: 'all', access: 'read' },
  });
  auths.memberKey = await keyFor(world.memberActor, { name: 'member', scope: all });
  auths.agentKey = await keyFor(world.ownerActor, { name: 'agent', ownerId: world.agent.id, scope: all });
  auths.scopedKey = await keyFor(world.ownerActor, {
    name: 'ops only',
    scope: { projects: [ops.id], access: 'read' },
  });
}, 60_000);

afterAll(async () => {
  await database?.drop();
});

const REFUSED = ['member', 'memberKey', 'agentKey'] as const;

describe('M12: reading the level of a project', () => {
  it('is normal without a position until somebody sets one', async () => {
    const listed = await call('GET', '/api/v1/projects', auths.member);
    expect(listed.status).toBe(200);
    expect(listed.body.items).toHaveLength(2);
    for (const item of listed.body.items) {
      expect(item).toMatchObject({ priority: 'normal', priorityPosition: null });
    }
    const one = await call('GET', '/api/v1/projects/PAY', auths.member);
    expect(one.status).toBe(200);
    expect(one.body).toMatchObject({ key: 'PAY', priority: 'normal', priorityPosition: null });
  });

  it('is what was set, in GET /projects and GET /projects/{project}, for everyone who reads it', async () => {
    await database.pool.query("UPDATE project SET priority = 0, priority_position = 3 WHERE key = 'OPS'");
    for (const who of ['owner', 'member', 'memberKey', 'agentKey', 'scopedKey'] as const) {
      const listed = await call('GET', '/api/v1/projects', auths[who]);
      const item = listed.body.items.find((project: { key: string }) => project.key === 'OPS');
      expect(item, who).toMatchObject({ priority: 'low', priorityPosition: 3 });
      const one = await call('GET', '/api/v1/projects/ops', auths[who]);
      expect(one.status, who).toBe(200);
      expect(one.body, who).toMatchObject({ key: 'OPS', priority: 'low', priorityPosition: 3 });
    }
  });

  it('answers 404 for an unknown project, 403 outside the key and 401 without a login', async () => {
    expect(await call('GET', '/api/v1/projects/NOPE', auths.owner)).toMatchObject({
      status: 404,
      body: { code: 'NOT_FOUND' },
    });
    expect(await call('GET', '/api/v1/projects/PAY', auths.scopedKey)).toMatchObject({
      status: 403,
      body: { code: 'FORBIDDEN' },
    });
    expect((await call('GET', '/api/v1/projects/PAY', null)).status).toBe(401);
  });

  it('is described in the OpenAPI document', async () => {
    const { body } = await call('GET', '/api/v1/openapi.json', null);
    const routes = body.paths['/api/v1/projects/{project}'];
    expect(Object.keys(routes).sort()).toEqual(['delete', 'get', 'patch']);
    const schemaOf = (route: { responses: Record<string, { content: Record<string, unknown> }> }) =>
      JSON.stringify(route.responses['200']?.content['application/json']);
    expect(schemaOf(routes.get)).toContain('"enum":["low","normal","high"]');
    expect(routes.patch.description).toContain('owners and admins');
    expect(body.paths['/api/v1/projects'].post.description).toContain('owners and admins');
  });
});

describe('M12: PATCH /projects/{project} with a level', () => {
  it('changes it for an owner and an admin, by session or key, and clears the position', async () => {
    const levels = { owner: 'high', admin: 'low', ownerKey: 'normal' } as const;
    for (const who of ['owner', 'admin', 'ownerKey'] as const) {
      await database.pool.query("UPDATE project SET priority_position = 5 WHERE key = 'PAY'");
      const changed = await call('PATCH', '/api/v1/projects/PAY', auths[who], { priority: levels[who] });
      expect(changed.status, JSON.stringify(changed.body)).toBe(200);
      expect(changed.body, who).toMatchObject({ priority: levels[who], priorityPosition: null });
      const read = await call('GET', '/api/v1/projects/PAY', auths.member);
      expect(read.body, who).toMatchObject({ priority: levels[who], priorityPosition: null });
    }
  });

  it("refuses a member's session, a member's key and an agent's key, and saves no field", async () => {
    const before = await rowOf('PAY');
    for (const who of REFUSED) {
      const refused = await call('PATCH', '/api/v1/projects/PAY', auths[who], {
        name: 'Taken over',
        description: 'By somebody else',
        usesCycles: false,
        priority: 'high',
      });
      expect(refused, who).toMatchObject({ status: 403, body: { code: 'FORBIDDEN', detail: REFUSAL } });
      expect(await rowOf('PAY'), who).toEqual(before);
    }
    const readOnly = await call('PATCH', '/api/v1/projects/PAY', auths.ownerReadKey, { priority: 'high' });
    expect(readOnly.status).toBe(403);
    expect(await rowOf('PAY')).toEqual(before);

    // The same request without the level is theirs to make.
    const renamed = await call('PATCH', '/api/v1/projects/PAY', auths.agentKey, { name: 'Payouts' });
    expect(renamed.status).toBe(200);
    expect(renamed.body).toMatchObject({ name: 'Payouts', priority: 'normal' });
  });

  it('answers 400 for a level that does not exist', async () => {
    const answer = await call('PATCH', '/api/v1/projects/PAY', auths.owner, { priority: 'urgent' });
    expect(answer).toMatchObject({ status: 400, body: { code: 'BAD_REQUEST' } });
  });
});

describe('M12: POST /projects with a level', () => {
  it('takes one from an owner and an admin', async () => {
    const levels = { owner: 'high', admin: 'low', ownerKey: 'normal' } as const;
    for (const [index, who] of (['owner', 'admin', 'ownerKey'] as const).entries()) {
      const key = `NEW${index}`;
      const created = await call('POST', '/api/v1/projects', auths[who], {
        key,
        name: 'New one',
        priority: levels[who],
      });
      expect(created.status, JSON.stringify(created.body)).toBe(201);
      expect(created.body, who).toMatchObject({ key, priority: levels[who], priorityPosition: null });
      expect((await call('GET', `/api/v1/projects/${key}`, auths.member)).body.priority).toBe(levels[who]);
    }
  });

  it("refuses one from a member's session, a member's key and an agent's key, and creates nothing", async () => {
    const before = await database.db.select().from(schema.project);
    for (const who of REFUSED) {
      for (const priority of ['high', 'normal']) {
        const refused = await call('POST', '/api/v1/projects', auths[who], {
          key: 'MINE',
          name: 'My own',
          priority,
        });
        expect(refused, who).toMatchObject({ status: 403, body: { code: 'FORBIDDEN', detail: REFUSAL } });
      }
    }
    expect(await database.db.select().from(schema.project)).toHaveLength(before.length);
    // Without a level they still create projects, at normal.
    const plain = await call('POST', '/api/v1/projects', auths.agentKey, { key: 'MINE', name: 'My own' });
    expect(plain.status).toBe(201);
    expect(plain.body.priority).toBe('normal');
  });
});
