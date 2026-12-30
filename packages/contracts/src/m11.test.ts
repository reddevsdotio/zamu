// M11 contract additions: what the browser and the CLI may send, that nothing in an event can hold
// text a person wrote, the inputs and answers of the /usage routes, the CLI shapes and USAGE_OFF.
import { describe, expect, it } from 'vitest';
import { cliOutput } from './cli';
import { apiErrors } from './contract';
import { Me } from './entities';
import { PROBLEM_STATUS, problem } from './problem';
import { meFixture } from './testing/fixtures';
import {
  BrowserUsageEvent,
  CliCommandReport,
  GetTaskLifecycleInput,
  GetUsageSummaryInput,
  isUsageUiValue,
  ListUsageEventsInput,
  parseUsageClientHeader,
  RecordCliReportsInput,
  RecordUsageEventsInput,
  TaskLifecycle,
  USAGE_CLIENT_HEADER,
  USAGE_HEADER,
  USAGE_RETENTION_DAYS,
  USAGE_ROUTE_HEADER,
  USAGE_UI_EVENT_NAMES,
  USAGE_UI_EVENTS,
  UsageCommand,
  UsageEvent,
  UsageProcedure,
  UsageRoute,
} from './usage';

const at = '2026-12-30T12:31:24Z';
/** What a person might write, and what an address or a typed value looks like. */
const CONTENT = [
  'Fix the payout bug',
  'Fix',
  'https://zamu.example.com/w/acme/p/PAY?q=payout',
  '/w/acme?q=payout',
  'ana@example.com',
];

const reportFixture = {
  command: 'tasks update',
  flags: ['--status', '--json'],
  task: 'PM-66',
  exitCode: 1,
  code: 'OPEN_ITEMS',
  durationMs: 412,
  attempts: 1,
  queued: false,
  timedOut: false,
  at,
  version: '0.17.0',
  machine: 'kaggia',
  branch: 'feat/usage-cli',
};

describe('usage names', () => {
  it('names the headers and the retention', () => {
    expect([USAGE_HEADER, USAGE_ROUTE_HEADER, USAGE_CLIENT_HEADER]).toEqual([
      'x-zamu-usage',
      'x-zamu-route',
      'x-zamu-client',
    ]);
    expect(USAGE_RETENTION_DAYS).toBe(180);
  });

  it('takes route patterns, procedures and command paths', () => {
    for (const route of ['/', '/__ui', '/w/$workspace/', '/w/$workspace/p/$projectKey/$taskKey', '/p/$']) {
      expect(UsageRoute.safeParse(route).success, route).toBe(true);
    }
    for (const name of ['tasks.update', 'fn.listKeys']) expect(UsageProcedure.parse(name)).toBe(name);
    for (const name of ['zamu', 'tasks update']) expect(UsageCommand.parse(name)).toBe(name);
  });

  it.each(CONTENT)('refuses %s as a route, a procedure and a command', (text) => {
    for (const schema of [UsageRoute, UsageProcedure, UsageCommand]) {
      expect(schema.safeParse(text).success).toBe(false);
    }
  });

  it('reads the client header', () => {
    expect(parseUsageClientHeader('browser')).toEqual({ client: 'browser', clientVersion: null });
    expect(parseUsageClientHeader('desktop/0.17.0-rc.1')).toEqual({
      client: 'desktop',
      clientVersion: '0.17.0-rc.1',
    });
    expect(parseUsageClientHeader('desktop/my own')).toEqual({ client: 'desktop', clientVersion: null });
    for (const value of [null, undefined, '', 'cli/0.17.0', 'desktop/1/2']) {
      expect(parseUsageClientHeader(value)).toBeNull();
    }
  });
});

describe('interface events', () => {
  it('keeps the names the events are stored under, each with unique values', () => {
    // Renaming one splits its history in two.
    for (const name of [
      'shortcut',
      'palette.open',
      'palette.run',
      'home.tab',
      'home.group.toggle',
      'home.group.more',
      'tasks.view',
      'tasks.group',
      'tasks.sort',
      'tasks.filter',
      'tasks.search',
      'tasks.bulk',
      'task.open',
      'task.section',
      'task.status.way',
      'inbox.filter',
      'inbox.action',
      'sidebar.link',
      'sidebar.toggle',
      'quickcreate.open',
      'desktop.open',
    ]) {
      expect(USAGE_UI_EVENT_NAMES).toContain(name);
    }
    for (const [name, values] of Object.entries(USAGE_UI_EVENTS)) {
      expect(name).toMatch(/^[a-z]+(\.[a-z]+(-[a-z]+)*)*$/);
      expect(new Set<string>(values).size, name).toBe(values.length);
    }
  });

  it('holds short fixed words, never something that could be a key, an id or a sentence', () => {
    for (const [name, values] of Object.entries(USAGE_UI_EVENTS)) {
      if (name === 'shortcut') continue;
      for (const value of values) expect(value, name).toMatch(/^[a-zA-Z]+([.-][a-zA-Z]+)*$/);
    }
  });

  it('takes only the values of the event', () => {
    expect(isUsageUiValue('shortcut', 'G H')).toBe(true);
    expect(isUsageUiValue('home.tab', 'agents')).toBe(true);
    expect(isUsageUiValue('home.tab', 'board')).toBe(false);
    expect(isUsageUiValue('home.tab', null)).toBe(false);
    expect(isUsageUiValue('tasks.search', undefined)).toBe(true);
    for (const text of CONTENT) expect(isUsageUiValue('tasks.search', text)).toBe(false);
  });
});

describe('what the browser sends', () => {
  it('parses views and interface events', () => {
    expect(BrowserUsageEvent.parse({ kind: 'view', name: '/w/$workspace/', at, visibleMs: 900 })).toEqual({
      kind: 'view',
      name: '/w/$workspace/',
      at,
      project: null,
      task: null,
      durationMs: null,
      visibleMs: 900,
    });
    const ui = { kind: 'ui', name: 'task.open', value: 'peek', at, project: 'pay', task: 'pay-1' };
    expect(BrowserUsageEvent.parse(ui)).toEqual({ ...ui, route: null, project: 'PAY', task: 'PAY-1' });
  });

  it.each(CONTENT)('lets %s through nowhere', (text) => {
    const view = { kind: 'view', name: '/w/$workspace/', at, visibleMs: 1 };
    const ui = { kind: 'ui', name: 'tasks.search', at };
    expect(BrowserUsageEvent.safeParse({ ...view, name: text }).success).toBe(false);
    expect(BrowserUsageEvent.safeParse({ ...ui, name: text }).success).toBe(false);
    expect(BrowserUsageEvent.safeParse({ ...ui, value: text }).success).toBe(false);
    expect(BrowserUsageEvent.safeParse({ ...ui, route: text }).success).toBe(false);
    // A key that is no key does not cost the batch; unknown fields are dropped.
    // (A lone word of 2 to 6 letters has the shape of a project key, so only that one passes there.)
    const parsed = BrowserUsageEvent.parse({ ...ui, project: text, task: text, title: text });
    expect(parsed).toMatchObject({ project: text === 'Fix' ? 'FIX' : null, task: null });
    expect(parsed).not.toHaveProperty('title');
  });

  it('takes 1 to 50 events', () => {
    const event = { kind: 'ui', name: 'quickcreate.open', at };
    expect(RecordUsageEventsInput.safeParse({ events: [] }).success).toBe(false);
    expect(RecordUsageEventsInput.safeParse({ events: Array(50).fill(event) }).success).toBe(true);
    expect(RecordUsageEventsInput.safeParse({ events: Array(51).fill(event) }).success).toBe(false);
  });
});

describe('what the CLI sends', () => {
  it('parses a command report', () => {
    expect(CliCommandReport.parse(reportFixture)).toEqual({ ...reportFixture, unknown: null });
    expect(
      CliCommandReport.parse({ ...reportFixture, code: 'UNKNOWN_COMMAND', unknown: 'frobnicate' }).unknown,
    ).toBe('frobnicate');
  });

  it.each(CONTENT)('lets %s through nowhere', (text) => {
    for (const patch of [
      { command: text },
      { flags: [text] },
      { flags: [`--title=${text}`] },
      { unknown: text },
      { version: text },
    ]) {
      expect(CliCommandReport.safeParse({ ...reportFixture, ...patch }).success).toBe(false);
    }
    expect(CliCommandReport.parse({ ...reportFixture, task: text }).task).toBeNull();
  });

  it('takes 1 to 100 reports', () => {
    expect(RecordCliReportsInput.safeParse({ reports: [] }).success).toBe(false);
    expect(RecordCliReportsInput.safeParse({ reports: Array(100).fill(reportFixture) }).success).toBe(true);
    expect(RecordCliReportsInput.safeParse({ reports: Array(101).fill(reportFixture) }).success).toBe(false);
  });
});

describe('the usage reads', () => {
  it('reads the export query: one kind or several, a window in order, 1 to 1,000 events', () => {
    expect(ListUsageEventsInput.parse(undefined)).toEqual({ limit: 100 });
    expect(ListUsageEventsInput.parse({ kind: 'api', limit: '1000' })).toEqual({
      kind: ['api'],
      limit: 1000,
    });
    expect(ListUsageEventsInput.parse({ kind: ['ui', 'view', 'ui'] }).kind).toEqual(['ui', 'view']);
    expect(ListUsageEventsInput.parse({ since: '2026-12-01T01:00:00+01:00' }).since).toBe(
      '2026-12-01T00:00:00.000Z',
    );
    expect(ListUsageEventsInput.safeParse({ limit: 1001 }).success).toBe(false);
    expect(ListUsageEventsInput.safeParse({ kind: 'click' }).success).toBe(false);
    expect(ListUsageEventsInput.safeParse({ since: at, until: at }).error?.issues[0]?.path).toEqual([
      'until',
    ]);
  });

  it('reads the life cycle and summary queries', () => {
    expect(GetTaskLifecycleInput.parse({ project: 'pm', milestone: 'M10', limit: '200' })).toEqual({
      project: 'PM',
      milestone: 'M10',
      limit: 200,
    });
    expect(GetTaskLifecycleInput.safeParse({ limit: 201 }).success).toBe(false);
    expect(GetUsageSummaryInput.parse(undefined)).toEqual({});
  });

  it('keeps props to the fixed keys of the kind', () => {
    const event = {
      id: '0190a1b2-0000-7000-8000-00000000aa01',
      kind: 'api',
      name: 'tasks.get',
      at,
      actorId: null,
      onBehalfOfId: null,
      client: 'cli',
      clientVersion: '0.17.0',
      route: null,
      project: null,
      task: 'PAY-1',
      status: 200,
      code: null,
      durationMs: 4,
      machine: null,
      branch: null,
      props: { transport: 'rest', method: 'GET', title: 'x' },
    };
    expect(UsageEvent.parse(event).props).toEqual({ transport: 'rest', method: 'GET' });
    expect(UsageEvent.safeParse({ ...event, props: { visibleMs: 1 } }).success).toBe(false);
  });

  it('describes a task life cycle, in the API and in the CLI', () => {
    const task = {
      key: 'PM-66',
      project: 'PM',
      milestone: 'M10: CLI friction and status drift',
      status: 'done',
      outcome: 'done',
      assigneeKind: 'agent',
      imported: false,
      intervals: [
        { status: 'todo', from: '2026-12-14T09:02:11Z', to: '2026-12-14T10:40:03Z', by: 'person' },
        {
          status: 'in_progress',
          from: '2026-12-14T10:40:03Z',
          to: '2026-12-14T15:12:44Z',
          by: 'agent',
          usage: {
            apiCalls: 61,
            refusals: { OPEN_ITEMS: 2 },
            machines: ['kaggia'],
            branches: ['feat/m10'],
          },
        },
        { status: 'done', from: '2026-12-14T15:12:44Z', to: null, by: 'git' },
      ],
      msByStatus: { todo: 5_872_000, in_progress: 16_361_000 },
      reviewWaitMs: null,
      sentBack: 0,
      stuck: false,
    } as const;
    expect(TaskLifecycle.parse(task).msByStatus).toEqual(task.msByStatus);
    const data = { since: at, until: at, items: [task], nextCursor: null };
    expect(cliOutput('usage.lifecycle', data as never).schema).toBe('zamu.v1.usage.lifecycle');
    expect(
      cliOutput('usage.events', {
        since: null,
        until: null,
        items: [{ day: '2026-12-30', kind: 'api', count: 3 }],
        total: 3,
      }).schema,
    ).toBe('zamu.v1.usage.events');
  });

  it('answers 409 USAGE_OFF', () => {
    expect(PROBLEM_STATUS.USAGE_OFF).toBe(409);
    expect(apiErrors.USAGE_OFF.status).toBe(409);
    expect(problem('USAGE_OFF')).toMatchObject({ status: 409, title: 'Usage analytics is off' });
  });

  it('says on me whether the server records usage; an older server says nothing', () => {
    expect(Me.parse({ ...meFixture, usageAnalytics: true }).usageAnalytics).toBe(true);
    expect(Me.parse(meFixture).usageAnalytics).toBeUndefined();
  });
});
