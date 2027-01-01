// zamu tasks list across projects (M12), in-process against the real /api/v1 handler on a throwaway
// database with the dev seed: the order by project priority in text and JSON, over pages, each task's
// project level in the JSON, and the rule in the guides that tells agents to take the first task.
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type CliData, type ProjectPriority, parseCliOutput, projectPriorityToValue } from '@zamu/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createTestDatabase, type TestDatabase } from '../../../packages/db/test/index';
import { createApiFetchHandler } from '../../web/src/server/api/handler';
import { createServerContext, type ServerContext } from '../../web/src/server/context';
import { seedDevData } from '../../web/src/server/seed';
import type { CliIo, FetchLike } from '../src/io';
import { main } from '../src/main';

const URL = 'http://zamu.test';
const LEVELS: Record<string, ProjectPriority> = { PAY: 'low', WEB: 'high' };

let database: TestDatabase;
let server: ServerContext;
let handle: FetchLike;
let home: string;
let key: string;

/** The stdout of a command that has to succeed. */
async function ok(...args: string[]): Promise<string> {
  const out: string[] = [];
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => out.push(text),
    readStdin: async () => '',
    env: {
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
      ZAMU_URL: URL,
      ZAMU_KEY: key,
    },
    homeDir: home,
    cwd: home,
    isTTY: false,
    fetch: handle,
  };
  const code = await main(args, io);
  expect(code, out.join('')).toBe(0);
  return out.join('');
}

async function list(...args: string[]): Promise<CliData<'tasks.list'>> {
  const stdout = await ok('tasks', 'list', ...args, '--json');
  return (parseCliOutput(JSON.parse(stdout), 'tasks.list') as { data: CliData<'tasks.list'> }).data;
}

type Row = CliData<'tasks.list'>['items'][number];

/** Where a task belongs by the rule: Urgent, High, then by level and, inside a level, by priority. */
function place(row: Row): number {
  const priority = ['none', 'low', 'medium', 'high', 'urgent'].indexOf(row.priority);
  const level = ['low', 'normal', 'high'].indexOf(row.project.priority);
  return (priority >= 3 ? priority : 0) * 100 + level * 10 + priority;
}

const descending = (values: number[]) => [...values].sort((a, b) => b - a);

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_cli_m12_list' });
  database.pool.on('error', () => {});
  server = createServerContext({
    DATABASE_URL: database.url,
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-0123',
    BETTER_AUTH_URL: URL,
    PUBLIC_URL: URL,
  });
  handle = createApiFetchHandler(server);
  key = (await seedDevData(server, { planning: true })).agentKey;
  for (const [project, level] of Object.entries(LEVELS)) {
    await database.pool.query('update project set priority = $1 where key = $2', [
      projectPriorityToValue(level),
      project,
    ]);
  }
}, 60_000);

afterAll(async () => {
  await server?.pool.end();
  await database?.drop();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'zamu-cli-m12-list-'));
  return () => rm(home, { recursive: true, force: true });
});

describe('zamu tasks list across projects', () => {
  it('carries the level of its project on each task in the JSON', async () => {
    const { items } = await list('--limit', '200');
    expect(new Set(items.map((item) => item.project.key))).toEqual(new Set(Object.keys(LEVELS)));
    for (const item of items) expect(item.project.priority, item.key).toBe(LEVELS[item.project.key]);
    // The raw line has the field too: the parser above fills in normal when a server leaves it out.
    const raw = JSON.parse(await ok('tasks', 'list', '--project', 'PAY', '--json'));
    expect(raw.data.items[0].project.priority).toBe('low');
  });

  it('--sort priority prints Urgent and High tasks first, then tasks by project level', async () => {
    const { items } = await list('--sort', 'priority', '--limit', '200');
    const places = items.map(place);
    expect(places).toEqual(descending(places));
    // The seed has to tell this order from the one by task priority alone.
    const priorities = places.map((value) => value % 10);
    expect(priorities).not.toEqual(descending(priorities));

    const text = await ok('tasks', 'list', '--sort', 'priority', '--limit', '200');
    const printed = text.split('\n').flatMap((line) => line.match(/^(?:PAY|WEB)-\d+/)?.[0] ?? []);
    expect(printed).toEqual(items.map((item) => item.key));
  });

  it('keeps the status first without --sort', async () => {
    const { items } = await list('--limit', '200');
    const statuses = [...new Set(items.map((item) => item.status))];
    expect(statuses.length).toBeGreaterThan(2);
    const grouped = statuses.flatMap((status) => items.filter((item) => item.status === status));
    expect(items.map((item) => item.key)).toEqual(grouped.map((item) => item.key));
    for (const status of statuses) {
      const places = items.filter((item) => item.status === status).map(place);
      expect(places, status).toEqual(descending(places));
    }
  });

  it.each([[[]], [['--sort', 'priority']]])('pages with --cursor, each task once: %j', async (args) => {
    const whole = (await list(...args, '--limit', '200')).items.map((item) => item.key);
    const limit = Math.ceil(whole.length / 4);
    const seen: string[] = [];
    let pages = 0;
    for (let cursor: string | null = ''; cursor !== null; pages++) {
      const page: CliData<'tasks.list'> = await list(
        ...args,
        '--limit',
        String(limit),
        ...(cursor ? ['--cursor', cursor] : []),
      );
      seen.push(...page.items.map((item) => item.key));
      cursor = page.nextCursor;
    }
    expect(pages).toBeGreaterThanOrEqual(3);
    expect(seen).toEqual(whole);
  });
});

describe('zamu instructions', () => {
  it.each([[[]], [['working']]])(
    'tells agents to take the first task of their list they can start: %j',
    async (topic) => {
      const text = (await ok('instructions', ...topic)).replace(/\s+/g, ' ');
      expect(text).toContain('zamu tasks list --mine --status todo');
      expect(text).toMatch(/in the order the workspace cares about/);
      expect(text).toMatch(/take the first one you can start, unless a person named another/);
    },
  );
});
