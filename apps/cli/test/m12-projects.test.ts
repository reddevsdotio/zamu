// zamu and the priority of a project (M12), in-process against the real /api/v1 handler on a throwaway
// database: projects update for an owner's and an admin's key, the refusal for a member's and an agent's,
// what happens without an answer (nothing is queued), the order of projects list and the line of show.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CliData, type CliResultName, parseCliOutput } from '@zamu/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApiKey, createProject } from '../../../packages/core/src/index';
import {
  addMember,
  createUser,
  createWorld,
  projectRow,
  type World,
} from '../../../packages/core/src/testing/fixtures';
import { createTestDatabase, type TestDatabase } from '../../../packages/db/test/index';
import { createApiFetchHandler } from '../../web/src/server/api/handler';
import { createServerContext, type ServerContext } from '../../web/src/server/context';
import type { CliIo, FetchLike } from '../src/io';
import { main } from '../src/main';

const URL = 'http://zamu.test';
const SECRET = 'test-secret-test-secret-test-secret-0123';
const REFUSAL = "Only owners and admins set a project's priority";

let database: TestDatabase;
let server: ServerContext;
let handle: FetchLike;
let world: World;
let home: string;
const keys = { owner: '', admin: '', member: '', agent: '' };

interface RunResult {
  code: number;
  stdout: string;
  stderr: string;
}

async function zamu(
  args: string[],
  { key = keys.owner, fetch = handle }: { key?: string; fetch?: FetchLike } = {},
): Promise<RunResult> {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => '',
    env: {
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
      ZAMU_URL: URL,
      ZAMU_KEY: key,
      ZAMU_MACHINE: 'build-box',
    },
    homeDir: home,
    cwd: home,
    isTTY: false,
    fetch,
  };
  const code = await main(args, io);
  return { code, stdout: out.join(''), stderr: err.join('') };
}

function data<N extends CliResultName>(result: RunResult, name: N): CliData<N> {
  return (parseCliOutput(JSON.parse(result.stdout), name) as { data: CliData<N> }).data;
}

/** The stored level: 0 low, 1 normal, 2 high. */
const stored = async (key: string) => (await projectRow(database.db, world.workspaceId, key)).priority;

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_cli_m12' });
  database.pool.on('error', () => {});
  server = createServerContext({
    DATABASE_URL: database.url,
    BETTER_AUTH_SECRET: SECRET,
    BETTER_AUTH_URL: URL,
    PUBLIC_URL: URL,
  });
  handle = createApiFetchHandler(server);
  world = await createWorld(database.db, 'Northwind');
  const ada = await createUser(database.db, { name: 'Ada Admin' });
  await addMember(database.db, world.workspaceId, ada, 'admin');
  const scope = { projects: 'all' as const, access: 'write' as const };
  const keyFor = async (actor: World['ownerActor'], ownerId?: string) =>
    (await createApiKey(server, actor, { name: 'key', scope, ...(ownerId ? { ownerId } : {}) })).key;
  keys.owner = await keyFor(world.ownerActor);
  keys.admin = await keyFor({ ...world.ownerActor, userId: ada.id, role: 'admin' });
  keys.member = await keyFor(world.memberActor);
  keys.agent = await keyFor(world.ownerActor, world.agent.id);
}, 60_000);

afterAll(async () => {
  await server?.pool.end();
  await database?.drop();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'zamu-cli-m12-'));
  await database.pool.query('delete from project where workspace_id = $1', [world.workspaceId]);
  await createProject(server, world.ownerActor, { key: 'PAY', name: 'Payments' });
  return () => rm(home, { recursive: true, force: true });
});

describe('zamu projects update --priority', () => {
  it("changes the level with an owner's or admin's key and prints what projects show prints", async () => {
    const low = await zamu(['projects', 'update', 'PAY', '--priority', 'low']);
    expect(low.code, low.stderr).toBe(0);
    expect(await stored('PAY')).toBe(0);
    expect(low.stdout).toMatch(/^PAY {2}Payments\nPriority\s+Low\n/);
    expect(low.stdout).toBe((await zamu(['projects', 'show', 'PAY'])).stdout);

    // Any case, for the key and the level.
    const high = await zamu(['projects', 'update', 'pay', '--priority', 'High', '--json'], {
      key: keys.admin,
    });
    expect(high.code, high.stdout).toBe(0);
    expect(await stored('PAY')).toBe(2);
    const shown = data(await zamu(['projects', 'show', 'PAY', '--json']), 'projects.show');
    const updated = data(high, 'projects.update');
    expect(updated.project).toMatchObject({ key: 'PAY', priority: 'high', priorityPosition: null });
    expect(updated.repository).toEqual(shown.repository);
  });

  it.each(['member', 'agent'] as const)("refuses a %s's key with exit code 4", async (who) => {
    const human = await zamu(['projects', 'update', 'PAY', '--priority', 'high'], { key: keys[who] });
    expect(human.code).toBe(4);
    expect(human.stdout).toBe('');
    expect(human.stderr).toContain(`zamu: ${REFUSAL}`);
    const json = await zamu(['projects', 'update', 'PAY', '--priority', 'high', '--json'], {
      key: keys[who],
    });
    expect(json.code).toBe(4);
    expect(data(json, 'error')).toMatchObject({ code: 'FORBIDDEN', detail: REFUSAL });
    expect(await stored('PAY')).toBe(1);
  });

  it('exits 3 for a project that does not exist', async () => {
    const result = await zamu(['projects', 'update', 'NOPE', '--priority', 'high', '--json']);
    expect(result.code).toBe(3);
    expect(data(result, 'error').code).toBe('NOT_FOUND');
  });

  it('answers another value, or none, with a usage error and sends nothing', async () => {
    let requests = 0;
    const fetch: FetchLike = (request) => {
      requests += 1;
      return handle(request);
    };
    const wrong = await zamu(['projects', 'update', 'PAY', '--priority', 'urgent'], { fetch });
    expect(wrong.code).toBe(1);
    expect(wrong.stderr).toContain('--priority takes high, normal or low, not "urgent".');
    const none = await zamu(['projects', 'update', 'PAY'], { fetch });
    expect(none.code).toBe(1);
    expect(none.stderr).toContain("required option '--priority <level>' not specified");
    expect(requests).toBe(0);
  });

  it.each([
    ['no request gets an answer', () => true],
    ['the change gets none', (request: Request) => request.method === 'PATCH'],
  ])('is never queued: exit code 5 when %s', async (_name, lost) => {
    const fetch: FetchLike = async (request) => {
      if (lost(request)) throw new TypeError('fetch failed');
      return handle(request);
    };
    const result = await zamu(['projects', 'update', 'PAY', '--priority', 'high'], { fetch });
    expect(result.code, result.stdout).toBe(5);
    expect(result.stderr).toContain(
      "Nothing was queued: a project's priority never waits in the offline queue. Run this again once the server answers.",
    );
    const files = await readdir(join(home, 'state', 'zamu')).catch(() => []);
    expect(files).not.toContain('queue.json');
    expect(await stored('PAY')).toBe(1);
  });

  it('says in its help who may run it', async () => {
    const help = (await zamu(['projects', 'update', '--help'])).stdout.replace(/\s+/g, ' ');
    expect(help).toContain('only for the key of an owner or admin');
    expect(help).toContain('high, normal or low');
  });
});

describe('the priority in zamu projects list and show', () => {
  it('lists High first, then by position, then by name', async () => {
    const add = async (key: string, name: string, priority: number, priorityPosition: number | null) => {
      await createProject(server, world.ownerActor, { key, name });
      await database.pool.query(
        'update project set priority = $1, priority_position = $2 where key = $3 and workspace_id = $4',
        [priority, priorityPosition, key, world.workspaceId],
      );
    };
    await add('LOW', 'Aquarium', 0, 0);
    await add('HB', 'Beta', 2, null);
    await add('HA', 'Alpha', 2, null);
    await add('HZ', 'Zulu', 2, 0);
    await add('HY', 'Yankee', 2, 1);
    await add('NA', 'Atlas', 1, null);
    const order = ['HZ', 'HY', 'HA', 'HB', 'NA', 'PAY', 'LOW'];

    // Reading it is for everyone.
    const table = await zamu(['projects', 'list'], { key: keys.agent });
    const [header, ...rows] = table.stdout.trimEnd().split('\n');
    expect(header).toMatch(/^KEY\s+PRIORITY\s+OPEN\s/);
    expect(rows.map((row) => row.split(/\s+/).slice(0, 2))).toEqual(
      order.map((key) => [key, key.startsWith('H') ? 'High' : key === 'LOW' ? 'Low' : 'Normal']),
    );
    const json = data(await zamu(['projects', 'list', '--json']), 'projects.list');
    expect(json.items.map((item) => item.key)).toEqual(order);

    expect((await zamu(['projects', 'show', 'HZ'], { key: keys.member })).stdout).toMatch(
      /\nPriority\s+High\n/,
    );
  });
});
