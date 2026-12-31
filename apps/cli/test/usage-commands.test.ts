// zamu usage events, lifecycle and summary end to end (M11, PM-81), in-process against the real /api/v1
// handler on a throwaway database: one handler with usage analytics on and one with it off. The events and
// tasks lie in 2024, so the calls the tests make themselves (recorded today) are never in their windows.
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CliData,
  type CliResultName,
  parseCliOutput,
  problem,
  type TaskStatus,
  UsageEvent,
} from '@zamu/contracts';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { createApiKey, createProject } from '../../../packages/core/src/index';
import {
  createMilestoneRow,
  createTaskRow,
  createWorld,
  randomWorkspaceSlug,
  scopeOf,
  type World,
} from '../../../packages/core/src/testing/fixtures';
import { schema, usageEvent } from '../../../packages/db/src/index';
import { createTestDatabase, type TestDatabase } from '../../../packages/db/test/index';
import { createApiFetchHandler } from '../../web/src/server/api/handler';
import { createServerContext, type ServerContext } from '../../web/src/server/context';
import { networkFailure } from '../src/client';
import { duration } from '../src/format';
import { INSTRUCTIONS } from '../src/instructions';
import type { CliIo, FetchLike } from '../src/io';
import { main } from '../src/main';
import { queueability } from '../src/queue';

const URL = 'http://zamu.test';
const HOUR = 3_600_000;
/** The clock of the server and the CLI, unless a test says otherwise. */
const NOW = Date.parse('2024-12-20T12:00:00Z');

let database: TestDatabase;
let server: ServerContext;
let on: FetchLike;
let off: FetchLike;
let home: string;
let world: World;
const keys = {} as { owner: string; member: string; agent: string; scoped: string };

interface Options {
  fetch?: FetchLike;
  key?: string;
  columns?: number;
}

async function zamu(args: string[], { fetch = on, key = keys.owner, columns }: Options = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => '',
    env: {
      ZAMU_URL: URL,
      ZAMU_KEY: key,
      ZAMU_MACHINE: 'build-box',
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
    },
    homeDir: home,
    cwd: home,
    isTTY: false,
    now: () => NOW,
    fetch,
    ...(columns ? { columns } : {}),
  };
  const code = await main(args, io);
  return { code, stdout: out.join(''), stderr: err.join('') };
}

async function ok(args: string[], options?: Options): Promise<string> {
  const result = await zamu(args, options);
  expect(result.code, result.stderr || result.stdout).toBe(0);
  expect(result.stderr).toBe('');
  return result.stdout;
}

async function json<N extends CliResultName>(args: string[], name: N, options?: Options) {
  const output = JSON.parse(await ok([...args, '--json'], options));
  expect(output.schema).toBe(`zamu.v1.${name}`);
  return (parseCliOutput(output, name) as { data: CliData<N> }).data;
}

const lines = (text: string) => text.split('\n').filter(Boolean);
const eventLines = (text: string) => lines(text).map((line) => UsageEvent.parse(JSON.parse(line)));

type EventRow = typeof usageEvent.$inferInsert;
const PROPS = {
  view: { visibleMs: 90_000 },
  ui: { value: 'board' },
  api: { transport: 'rest', method: 'GET' },
  cli: { flags: [], unknown: null, attempts: 1, queued: false, timedOut: false },
};
function event(occurredAt: string, over: Partial<EventRow> = {}): EventRow {
  const kind = over.kind ?? 'api';
  const name = { view: '/w/$workspace/inbox', ui: 'tasks.view', api: 'tasks.get', cli: 'tasks show' }[kind];
  return {
    workspaceId: world.workspaceId,
    kind,
    name,
    client: 'cli',
    occurredAt: new Date(occurredAt),
    actorId: world.agent.id,
    durationMs: 20,
    props: PROPS[kind],
    ...over,
  };
}

/** Replaces every stored event. Returns the new ids in the given order. */
async function store(rows: EventRow[]): Promise<string[]> {
  await server.usage.flush();
  await database.db.delete(usageEvent);
  const ids: string[] = [];
  for (let i = 0; i < rows.length; i += 1000) {
    const added = await database.db
      .insert(usageEvent)
      .values(rows.slice(i, i + 1000))
      .returning({ id: usageEvent.id });
    ids.push(...added.map((row) => row.id));
  }
  return ids;
}

/** A task with this history: [hours after 2024-12-01, status]. The first entry creates it. */
async function task(
  project: { id: string },
  moves: [number, TaskStatus][],
  values: Partial<typeof schema.task.$inferInsert> = {},
): Promise<void> {
  const at = (hours: number) => new Date(Date.parse('2024-12-01T00:00:00Z') + hours * HOUR);
  const [last, status] = moves.at(-1) as [number, TaskStatus];
  const row = await createTaskRow(database.db, project.id, {
    createdById: world.owner.id,
    createdAt: at(moves[0]?.[0] ?? 0),
    updatedAt: at(last),
    status,
    closedAt: status === 'done' || status === 'canceled' ? at(last) : null,
    ...values,
  });
  await database.db.insert(schema.activity).values(
    moves.map(([hours, to], i) => ({
      workspaceId: world.workspaceId,
      projectId: project.id,
      taskId: row.id,
      type: i ? ('task.updated' as const) : ('task.created' as const),
      changes: [{ field: 'status' as const, from: moves[i - 1]?.[1] ?? null, to }],
      actorId: world.owner.id,
      createdAt: at(hours),
    })),
  );
}

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_cli_usage_cmd' });
  database.pool.on('error', () => {});
  server = createServerContext({
    DATABASE_URL: database.url,
    BETTER_AUTH_SECRET: 'test-secret-test-secret-test-secret-0123',
    BETTER_AUTH_URL: URL,
    PUBLIC_URL: URL,
    USAGE_ANALYTICS: 'on',
  });
  const clocked = { ...server, now: () => new Date(NOW) };
  on = createApiFetchHandler(clocked);
  const { usage: _usage, ...without } = clocked;
  off = createApiFetchHandler(without);

  world = await createWorld(database.db, 'Northwind', { slug: randomWorkspaceSlug('northwind') });
  const pay = await createProject(server, world.ownerActor, { key: 'PAY', name: 'Payments' });
  const web = await createProject(server, world.ownerActor, { key: 'WEB', name: 'Website' });
  await createProject(server, world.ownerActor, { key: 'OPS', name: 'Operations' });
  const place = { id: pay.id, workspaceId: world.workspaceId };
  const milestone = await createMilestoneRow(database.db, scopeOf(place), {
    name: 'Payouts v2',
    createdById: world.owner.id,
  });
  // PAY-1: Todo 2 h, In progress 26 h and 3 h, In review 1 h and 4 h; sent back once.
  await task(
    pay,
    [
      [0, 'todo'],
      [2, 'in_progress'],
      [28, 'in_review'],
      [29, 'in_progress'],
      [32, 'in_review'],
      [36, 'done'],
    ],
    { milestoneId: milestone.id },
  );
  // PAY-2: Todo 20 minutes, then In progress since 2024-12-02 00:20, 18 days and 11 hours before NOW.
  await task(pay, [
    [24, 'todo'],
    [24 + 1 / 3, 'in_progress'],
  ]);
  // WEB-1: Backlog 48 h, Canceled 24 h, Todo since.
  await task(web, [
    [0, 'backlog'],
    [48, 'canceled'],
    [72, 'todo'],
  ]);

  const keyOf = async (
    actor: World['ownerActor'],
    projects: 'all' | string[],
    ownerId?: string,
  ): Promise<string> =>
    (
      await createApiKey(server, actor, {
        name: 'key',
        scope: { projects, access: 'write' },
        ...(ownerId ? { ownerId } : {}),
      })
    ).key;
  keys.owner = await keyOf(world.ownerActor, 'all');
  keys.scoped = await keyOf(world.ownerActor, [pay.id]);
  keys.member = await keyOf(world.memberActor, 'all');
  // Acts for the member, who may not read usage.
  keys.agent = await keyOf(world.ownerActor, 'all', world.agent.id);
}, 60_000);

afterAll(async () => {
  await server?.usage.stop();
  await server?.pool.end();
  await database?.drop();
});

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'zamu-usage-cmd-'));
  return () => rm(home, { recursive: true, force: true });
});

describe('zamu usage events', () => {
  const some = () => [
    event('2024-11-20T11:59:59Z'),
    event('2024-11-20T12:00:00Z', { kind: 'cli' }),
    event('2024-12-01T23:59:59.999Z'),
    event('2024-12-02T00:00:00Z'),
    event('2024-12-02T08:00:00Z', { kind: 'cli' }),
    event('2024-12-02T09:00:00Z'),
    event('2024-12-02T10:00:00Z', { kind: 'view' }),
    event('2024-12-02T10:00:01Z', { kind: 'ui' }),
  ];

  it('counts per UTC day and kind over a day count, for the kinds asked for', async () => {
    await store(some());
    expect(await ok(['usage', 'events', '--since', '30d', '--kind', 'api,cli'])).toBe(
      [
        'Usage events · since 2024-11-20 12:00 UTC',
        'DAY (UTC)   API  CLI  TOTAL',
        '2024-11-20    0    1      1',
        '2024-12-01    1    0      1',
        '2024-12-02    2    1      3',
        'Total         3    2      5',
        '',
      ].join('\n'),
    );
    expect(
      await json(['usage', 'events', '--since', '30d', '--kind', 'cli', '--kind', 'API'], 'usage.events'),
    ).toEqual({
      since: '2024-11-20T12:00:00.000Z',
      until: null,
      items: [
        { day: '2024-11-20', kind: 'cli', count: 1 },
        { day: '2024-12-01', kind: 'api', count: 1 },
        { day: '2024-12-02', kind: 'api', count: 2 },
        { day: '2024-12-02', kind: 'cli', count: 1 },
      ],
      total: 5,
    });
  });

  it('takes dates and times for --since and --until, and says when there is nothing', async () => {
    await store(some());
    const window = ['--since', '2024-12-02', '--until', '2024-12-02T11:00:00+01:00'];
    expect(await json(['usage', 'events', ...window], 'usage.events')).toEqual({
      since: '2024-12-02T00:00:00.000Z',
      until: '2024-12-02T10:00:00.000Z',
      items: [
        { day: '2024-12-02', kind: 'api', count: 2 },
        { day: '2024-12-02', kind: 'cli', count: 1 },
      ],
      total: 3,
    });
    expect(await ok(['usage', 'events', '--month', '2023-02'])).toBe(
      'No usage events (2023-02-01 00:00 to 2023-03-01 00:00 UTC).\n',
    );
    expect(await ok(['usage', 'events', '--month', '2023-02', '--ndjson'])).toBe('');
  });

  it('prints every event of two months in a row once, across pages, and none of the months around them', async () => {
    const other = await createWorld(database.db, 'Globex', { slug: randomWorkspaceSlug('globex') });
    // 1,300 events in one millisecond, so a page ends between events of the same time.
    const burst = (time: string) => Array.from({ length: 1300 }, () => event(time));
    const spread = (month: string) =>
      Array.from({ length: 900 }, (_, i) =>
        event(new Date(Date.parse(`${month}-02T00:00:00Z`) + i * 40 * 60_000).toISOString(), {
          kind: (['view', 'ui', 'api', 'cli'] as const)[i % 4] as 'api',
        }),
      );
    const november = [
      event('2024-11-01T00:00:00.000Z'),
      ...spread('2024-11'),
      ...burst('2024-11-30T23:59:59.999Z'),
    ];
    const december = [
      ...burst('2024-12-01T00:00:00.000Z'),
      ...spread('2024-12'),
      event('2024-12-31T23:59:59.999Z'),
    ];
    const around = [
      event('2024-10-31T23:59:59.999Z'),
      event('2025-01-01T00:00:00.000Z'),
      event('2024-12-05T00:00:00.000Z', { workspaceId: other.workspaceId, actorId: null }),
    ];
    const ids = await store([...november, ...december, ...around]);

    const first = eventLines(await ok(['usage', 'events', '--month', '2024-11', '--ndjson']));
    const second = eventLines(await ok(['usage', 'events', '--month', '2024-12', '--ndjson']));
    expect(first).toHaveLength(november.length);
    expect(second).toHaveLength(december.length);
    expect(first.every(({ at }) => at.startsWith('2024-11-'))).toBe(true);
    expect(second.every(({ at }) => at.startsWith('2024-12-'))).toBe(true);
    const printed = [...first, ...second].map(({ id }) => id);
    expect(new Set(printed).size).toBe(printed.length);
    expect(printed.toSorted()).toEqual(ids.slice(0, november.length + december.length).toSorted());
    expect([...first, ...second].map(({ at }) => at)).toEqual(
      [...first, ...second].map(({ at }) => at).toSorted(),
    );
    // The counts page through the same events.
    expect((await json(['usage', 'events', '--month', '2024-12'], 'usage.events')).total).toBe(
      december.length,
    );
  });

  it('prints the events as the API returned them, fields it does not know included', async () => {
    await store([event('2024-12-02T00:00:00Z', { taskKey: 'PAY-1', projectKey: 'PAY' })]);
    const seen: unknown[] = [];
    const fetch: FetchLike = async (request) => {
      const response = await on(request);
      if (!request.url.includes('/usage/events')) return response;
      const page = (await response.json()) as { items: object[] };
      page.items = page.items.map((item) => ({ ...item, later: { field: 1 } }));
      seen.push(...page.items);
      return Response.json(page);
    };
    expect(await ok(['usage', 'events', '--month', '2024-12', '--ndjson'], { fetch })).toBe(
      `${JSON.stringify(seen[0])}\n`,
    );
    expect(seen).toMatchObject([{ kind: 'api', name: 'tasks.get', task: 'PAY-1', later: { field: 1 } }]);
  });

  it.each([
    ['does not answer', () => Promise.reject(networkFailure(new Error('socket hang up')))],
    [
      'answers 503',
      async () => Response.json(problem('INTERNAL_SERVER_ERROR', 'Restarting'), { status: 503 }),
    ],
    ['answers something else', async () => Response.json({ hello: 'proxy' })],
  ])('exits 5 when the server %s after the first page', async (_name, answer) => {
    await store(Array.from({ length: 1500 }, () => event('2024-12-02T00:00:00Z')));
    const fetch: FetchLike = (request) => (request.url.includes('cursor=') ? answer() : on(request));
    const result = await zamu(['usage', 'events', '--month', '2024-12', '--ndjson'], { fetch });
    expect(result.code).toBe(5);
    expect(eventLines(result.stdout)).toHaveLength(1000);
    expect(result.stderr).toMatch(/^zamu: /);
    // The counts of half a month are never printed.
    const counts = await zamu(['usage', 'events', '--month', '2024-12'], { fetch });
    expect([counts.code, counts.stdout]).toEqual([5, '']);
  });

  it('refuses flags that contradict each other or are not a time, before it asks the server', async () => {
    const calls: string[] = [];
    const fetch: FetchLike = (request) => {
      calls.push(request.url);
      return on(request);
    };
    const wrong: [string[], string][] = [
      [['--month', '2024-12', '--since', '30d'], '--month is a whole month'],
      [['--month', '2024-12', '--until', '2024-12-05'], '--month is a whole month'],
      [['--month', '2024-13'], 'is not a month. Use YYYY-MM'],
      [['--month', 'december'], 'is not a month. Use YYYY-MM'],
      [['--since', '30'], 'is not a day count (30d)'],
      [['--since', '0d'], 'is not a day count (30d)'],
      [['--since', '2024-02-30'], 'is not a day count (30d)'],
      [['--since', '2024-12-01T09:00'], 'is not a day count (30d)'],
      [['--until', '3d'], '--until "3d" is not a date'],
      [['--since', '2024-12-05', '--until', '2024-12-05'], 'until must be after since'],
      [['--kind', 'api,click'], 'view, ui, api, cli'],
    ];
    for (const [flags, message] of wrong) {
      const result = await zamu(['usage', 'events', ...flags], { fetch });
      expect([result.code, result.stdout], flags.join(' ')).toEqual([1, '']);
      expect(result.stderr).toContain(message);
    }
    const both = await zamu(['usage', 'events', '--ndjson', '--json'], { fetch });
    expect(both.code).toBe(1);
    expect(parseCliOutput(JSON.parse(both.stdout), 'error').data.detail).toContain('not both');
    expect(calls).toEqual([]);
  });
});

describe('zamu usage lifecycle', () => {
  it('prints the time per status of each task of a milestone or a project', async () => {
    const milestone = await ok([
      ...['usage', 'lifecycle', '--project', 'pay', '--milestone', 'payouts V2', '--since', '30d'],
    ]);
    expect(milestone).toBe(
      [
        '1 task · 2024-11-20 12:00 to 2024-12-20 12:00 UTC',
        'KEY    STATUS  SO FAR  BACKLOG  TODO  IN PROGRESS  IN REVIEW  REVIEW WAIT  SENT BACK  STUCK',
        'PAY-1  Done    -       -        2h    1d 5h        5h         8h           1          -',
        'SO FAR is the time in the current status, which the columns after it leave out.',
        '',
      ].join('\n'),
    );
    const web = lines(await ok(['usage', 'lifecycle', '--project', 'WEB']));
    expect(web[1]?.split(/\s{2,}/)).toContain('CANCELED');
    expect(web[2]?.split(/\s{2,}/)).toEqual([
      'WEB-1',
      'Todo',
      '16d 12h',
      '2d',
      '-',
      '-',
      '-',
      '1d',
      '-',
      '-',
      '-',
    ]);
    expect(await ok(['usage', 'lifecycle', '--project', 'OPS'])).toMatch(/^No tasks \(/);
  });

  it('prints the intervals with --json, every page of them, with usage analytics off too', async () => {
    const urls: string[] = [];
    // Two tasks per page, so the three tasks need a second one.
    const paged =
      (handler: FetchLike): FetchLike =>
      (request) => {
        if (!request.url.includes('/usage/lifecycle')) return handler(request);
        urls.push(request.url);
        return handler(new Request(request.url.replace('limit=200', 'limit=2'), request));
      };
    for (const handler of [on, off]) {
      urls.length = 0;
      const report = await json(['usage', 'lifecycle'], 'usage.lifecycle', { fetch: paged(handler) });
      expect(report.items.map((item) => item.key).toSorted()).toEqual(['PAY-1', 'PAY-2', 'WEB-1']);
      expect(report).toMatchObject({
        since: '2024-09-21T12:00:00.000Z',
        until: '2024-12-20T12:00:00.000Z',
        nextCursor: null,
      });
      expect(report.items.find((item) => item.key === 'PAY-2')).toMatchObject({
        status: 'in_progress',
        intervals: [
          { status: 'todo', from: '2024-12-02T00:00:00.000Z', to: '2024-12-02T00:20:00.000Z' },
          { status: 'in_progress', from: '2024-12-02T00:20:00.000Z', to: null },
        ],
        msByStatus: { todo: 1_200_000 },
      });
      expect(urls).toHaveLength(2);
      // The second page names the window of the first.
      expect(decodeURIComponent(urls[1] as string)).toContain('until=2024-12-20T12:00:00.000Z');
    }
  });

  it('marks stuck tasks and says how many were imported', async () => {
    const fetch: FetchLike = async (request) => {
      const page = (await (await on(request)).json()) as { items: object[] };
      page.items = page.items.map((item) => ({ ...item, stuck: true, imported: true }));
      return Response.json(page);
    };
    const text = lines(await ok(['usage', 'lifecycle', '--project', 'PAY'], { fetch }));
    expect(text.slice(2, 4).every((line) => line.endsWith('  yes'))).toBe(true);
    expect(text.at(-1)).toBe('2 tasks were imported from Backlog.md: the time before the import is unknown.');
  });

  it('exits 3 for a project or milestone that does not exist, and 1 for a bad --since', async () => {
    expect((await zamu(['usage', 'lifecycle', '--project', 'NOPE'])).code).toBe(3);
    expect((await zamu(['usage', 'lifecycle', '--milestone', 'Nothing'])).code).toBe(3);
    expect((await zamu(['usage', 'lifecycle', '--since', 'monday'])).code).toBe(1);
  });
});

describe('zamu usage summary', () => {
  const route = `/w/$workspace/${'a-long-segment/'.repeat(12)}`;
  const rows = () => [
    event('2024-12-10T09:00:00Z', { kind: 'view', client: 'browser', durationMs: 1250 }),
    event('2024-12-10T09:05:00Z', { kind: 'view', client: 'browser', name: route, durationMs: 300 }),
    event('2024-12-10T09:01:00Z', { kind: 'ui', client: 'browser' }),
    ...[0, 1, 2, 3, 4].map((minute) =>
      event(`2024-12-10T10:0${minute}:00Z`, { taskKey: 'PAY-2', projectKey: 'PAY', status: 200 }),
    ),
    event('2024-12-10T11:00:00Z', { name: 'tasks.update', status: 409, code: 'OPEN_ITEMS' }),
    ...Array.from({ length: 12 }, (_, i) =>
      event('2024-12-11T10:00:00Z', { name: `labels.step${String.fromCharCode(97 + i)}`, durationMs: i }),
    ),
    event('2024-12-12T10:00:00Z', { kind: 'cli', status: 0 }),
    event('2024-12-12T10:01:00Z', {
      kind: 'cli',
      name: 'tasks',
      status: 1,
      code: 'UNKNOWN_COMMAND',
      props: { ...PROPS.cli, unknown: 'finish' },
    }),
    event('2024-12-12T10:02:00Z', {
      kind: 'cli',
      name: 'tasks list',
      status: 1,
      code: 'UNKNOWN_FLAG',
      props: { ...PROPS.cli, unknown: 'state' },
    }),
    event('2024-12-12T10:03:00Z', {
      kind: 'cli',
      name: 'tasks update',
      status: 7,
      props: { ...PROPS.cli, queued: true, timedOut: true },
    }),
    // Older than 30 days.
    event('2024-11-05T10:00:00Z', { name: 'cycles.list' }),
  ];

  it('prints every section for the last 30 days, at most 100 columns wide', async () => {
    await store(rows());
    const text = await ok(['usage', 'summary']);
    expect(text.split('\n')[0]).toBe('Usage summary · 2024-11-20 12:00 to 2024-12-20 12:00 UTC');
    expect(Math.max(...text.split('\n').map((line) => [...line].length))).toBeLessThanOrEqual(100);
    const headings = text
      .split('\n\n')
      .slice(1)
      .map((block) => block.split('\n')[0]?.split(' · ')[0]);
    expect(headings).toEqual([
      ...['Screens by views', 'Screens by visible time', 'Slowest screens to load', 'Screens nobody opened'],
      ...['Interface events', 'Interface events that never happened'],
      ...['API calls by procedure', 'Slowest procedures', 'Refused calls'],
      ...['zamu commands', 'Unknown zamu commands', 'Unknown zamu flags', 'Commands without an answer'],
      ...['Tasks read more than 3 times within an hour', 'Project OPS', 'Project PAY', 'Project WEB'],
    ]);
    for (const pattern of [
      /\/w\/\$workspace\/inbox +1 +1\.3 s +1\.3 s\n/,
      / {2}\/w\/\$workspace\/a-long-segment\/.*… +1 +1m\n/,
      / {2}tasks\.view +board +1\n/,
      / {2}tasks\.get +5 +20 ms +20 ms\n/,
      / {2}… 4 more\n/,
      / {2}OPEN_ITEMS +tasks\.update +1\n/,
      / {2}finish +1\n/,
      / {2}tasks list +--state +1\n/,
      /Commands without an answer · 1 queued, 1 timed out\n/,
      / {2}PAY-2 +claude-dev-\S+ +5\n/,
      /Project OPS · Operations · no status changes\n/,
      /Median review wait: 8h\n {2}Sent back: PAY-1 \(1\)\n {2}Stuck now: none\n/,
      / {2}In progress +2 +14h 30m +23h 42m\n/,
    ]) {
      expect(text).toMatch(pattern);
    }
    expect(text).not.toContain('cycles.list');
    expect(await ok(['usage', 'summary', '--since', '2024-11-01'])).toContain('2024-11-01 00:00 to');
    // On a narrower terminal the names give way.
    const narrow = await ok(['usage', 'summary'], { columns: 80 });
    expect(Math.max(...narrow.split('\n').map((line) => [...line].length))).toBeLessThanOrEqual(80);
  });

  it('says in one line that a section is empty', async () => {
    await store([]);
    const window = ['--since', '2023-01-01', '--until', '2023-02-01'];
    const text = await ok(['usage', 'summary', ...window]);
    const blocks = text.split('\n\n').map((block) => block.trimEnd());
    expect(blocks.every((block) => !block.includes('\n'))).toBe(true);
    expect(blocks).toContain('Screens by views · none');
    expect(blocks).toContain('Screens nobody opened · all of them: no page view was recorded');
    expect(blocks).toContain('Commands without an answer · 0 queued, 0 timed out');
    expect(blocks).toContain('Project PAY · Payments · no status changes');
    const data = await json(['usage', 'summary', ...window], 'usage.summary');
    expect(data).toMatchObject({ since: '2023-01-01T00:00:00.000Z', procedures: { byCalls: [] } });
  });
});

describe('who can read, and a server that records nothing', () => {
  const reads = ['events', 'lifecycle', 'summary'];

  it.each(['member', 'agent', 'scoped'] as const)('exits 4 for the %s key and says who can', async (name) => {
    const readers =
      'Owners, admins and agents that act for one can read usage, with an API key for all projects.';
    for (const read of reads) {
      const result = await zamu(['usage', read], { key: keys[name] });
      expect([result.code, result.stdout], read).toEqual([4, '']);
      expect(result.stderr).toContain(`\n  ${readers}\n`);
      const envelope = await zamu(['usage', read, '--json'], { key: keys[name] });
      const { code, detail } = parseCliOutput(JSON.parse(envelope.stdout), 'error').data;
      expect(code).toBe('FORBIDDEN');
      expect(detail).toMatch(/[^.]\. Owners, admins/);
    }
  });

  it('exits 1 for events and summary when the switch is off, and says how to turn it on', async () => {
    for (const args of [['events'], ['events', '--ndjson'], ['summary']]) {
      const result = await zamu(['usage', ...args], { fetch: off });
      expect([result.code, result.stdout]).toEqual([1, '']);
      expect(result.stderr).toContain(
        "zamu: This server does not record usage.\n  To turn it on, set USAGE_ANALYTICS=on in the server's environment",
      );
    }
    expect((await zamu(['usage', 'lifecycle'], { fetch: off })).code).toBe(0);
  });
});

describe('instructions and the offline queue', () => {
  it('names the three commands in zamu instructions and in the help', async () => {
    const overview = await ok(['instructions']);
    expect(overview).toBe(INSTRUCTIONS.overview);
    expect(overview).toContain('  zamu usage summary, zamu usage events, zamu usage lifecycle\n');
    const help = await ok(['usage', '--help']);
    for (const read of ['events', 'lifecycle', 'summary']) expect(help).toMatch(new RegExp(`\\n  ${read} `));
  });

  it('never queues a usage command: without an answer it exits 5 and leaves no queue behind', async () => {
    const away: FetchLike = () => Promise.reject(networkFailure(new Error('connect ECONNREFUSED')));
    for (const args of [['events'], ['events', '--ndjson'], ['lifecycle'], ['summary']]) {
      const result = await zamu(['usage', ...args], { fetch: away });
      expect([result.code, result.stdout]).toEqual([5, '']);
      expect(result.stderr).not.toContain('queued');
    }
    for (const call of ['usage.listEvents', 'usage.lifecycle', 'usage.summary']) {
      expect(queueability(call, {})).toBeNull();
    }
    expect(await readdir(join(home, 'state', 'zamu')).catch(() => [])).not.toContain('queue.json');
  });
});

it('writes a length of time in its two largest units', () => {
  const at = (days: number, hours = 0, minutes = 0, seconds = 0) =>
    duration((((days * 24 + hours) * 60 + minutes) * 60 + seconds) * 1000);
  expect([at(3, 4, 59), at(2), at(0, 4, 12), at(0, 4), at(0, 0, 12, 59), at(0, 0, 0, 45), at(0)]).toEqual([
    ...['3d 4h', '2d', '4h 12m', '4h', '12m', '45s', '0s'],
  ]);
});
