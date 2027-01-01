// The dev seed with its second workspace, through /api/v1 against a throwaway database: each
// workspace has its own PAY and its own claude-dev, every key stays in its workspace, the admin
// still lands on the first workspace, and a second run adds keys without duplicating anything.
// With pullRequests, PAY has requests in every state, archived tasks and check-again days. With inbox
// (and everything else scripts/dev-seed.ts turns on), the admin's Inbox matches the M9 design's sample, and
// PAY has a task for each kind of status drift, and the projects of Reddevs are ranked. The same run gives the usage reports a month to show, with
// names and values from the app's own lists only.
import { createAuth } from '@zamu/auth';
import {
  contract,
  isUsageUiValue,
  type ProjectRanking,
  type TaskLifecyclePage,
  type UsageEvent,
  type UsageSummary,
  type UsageUiEventName,
} from '@zamu/contracts';
import { type Actor, type CoreContext, createUsageRecorder, listInbox } from '@zamu/core';
import { createTestDatabase, type TestDatabase } from '@zamu/db/test';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApiFetchHandler } from './api/index';
import { type SeedResult, seedDevData } from './seed';
import { PAGE_ROUTES } from './usage-routes';

const ORIGIN = 'http://localhost:3000';
const SECRET = 'test-secret-test-secret-test-secret-0123';

let database: TestDatabase;
let core: CoreContext;
let handle: (request: Request) => Promise<Response>;
let first: SeedResult;
let again: SeedResult;

async function get(path: string, key: string, headers: Record<string, string> = {}) {
  const response = await handle(
    new Request(`${ORIGIN}${path}`, { headers: { authorization: `Bearer ${key}`, ...headers } }),
  );
  // biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
  const body: any = await response.json();
  return { status: response.status, body };
}

beforeAll(async () => {
  database = await createTestDatabase({ prefix: 'pm_web_seed_two' });
  database.pool.on('error', () => {});
  core = {
    db: database.db,
    auth: createAuth({ db: database.db, secret: SECRET, baseUrl: ORIGIN }),
    publicUrl: ORIGIN,
  };
  handle = createApiFetchHandler(core);
  const options = { planning: true, dashboard: true, secondWorkspace: true, pullRequests: true };
  first = await seedDevData(core, options);
  again = await seedDevData(core, options);
}, 120_000);

afterAll(async () => {
  await database?.drop();
});

describe('dev seed with a second workspace', () => {
  it('creates Globex with its own PAY, a second project and its own claude-dev', () => {
    expect(first.workspace).toMatchObject({ name: 'Reddevs', slug: 'reddevs' });
    expect(first.second).toMatchObject({
      workspace: { name: 'Globex', slug: 'globex' },
      created: true,
      agent: { name: 'claude-dev' },
      createdProjects: [
        { key: 'PAY', tasks: 5 },
        { key: 'BEN', tasks: 3 },
      ],
    });
    expect(first.second?.agent.id).not.toBe(first.agent.id);
  });

  it('keeps every key in its own workspace', async () => {
    const second = first.second as NonNullable<SeedResult['second']>;
    const firstMe = await get('/api/v1/me', first.agentKey);
    const secondMe = await get('/api/v1/me', second.agentKey);
    expect(firstMe.body.workspace).toMatchObject({ slug: 'reddevs' });
    expect(secondMe.body.workspace).toMatchObject({ slug: 'globex' });

    const firstTask = await get('/api/v1/tasks/PAY-1', first.adminKey);
    const secondTask = await get('/api/v1/tasks/PAY-1', second.adminKey);
    expect(firstTask.body.title).toBe('Remove legacy v0 checkout routes');
    expect(secondTask.body.title).toBe('Holiday pay rounds down for part-time staff');

    const names = async (key: string) =>
      (await get('/api/v1/projects', key)).body.items.map((p: { key: string; name: string }) => p.name);
    expect(await names(first.adminKey)).toEqual(expect.arrayContaining(['Payments', 'Web app']));
    expect((await names(second.adminKey)).sort()).toEqual(['Benefits', 'Payroll']);

    const mismatch = await get('/api/v1/me', second.adminKey, { 'x-zamu-workspace': 'reddevs' });
    expect(mismatch.status).toBe(403);
    expect(mismatch.body.code).toBe('WORKSPACE_MISMATCH');
  });

  it('leaves the first workspace as the one the admin lands on', async () => {
    const row = await database.db.query.user.findFirst({
      columns: { lastWorkspaceId: true },
      where: { id: first.admin.id },
    });
    expect(row?.lastWorkspaceId).toBe(first.workspaceId);
  });

  it('runs again without duplicating workspaces, projects or agents', async () => {
    expect(again.bootstrapped).toBe(false);
    expect(again.createdProjects).toEqual([]);
    expect(again.agent.id).toBe(first.agent.id);
    expect(again.second).toMatchObject({
      workspace: { id: first.second?.workspace.id },
      created: false,
      agent: { id: first.second?.agent.id },
      createdProjects: [],
    });
    expect(again.second?.agentKey).not.toBe(first.second?.agentKey);
    const organizations = await database.db.query.organization.findMany({ columns: { slug: true } });
    expect(organizations.map((o) => o.slug).sort()).toEqual(['globex', 'reddevs']);
    const tasks = await get('/api/v1/tasks?project=PAY', again.second?.adminKey as string);
    expect(tasks.body.items).toHaveLength(5);
  });
});

describe('dev seed with pull requests, archive and check again', () => {
  // PAY-12 onward, in the order of REQUEST_TASKS in seed.ts.
  const keys = {
    refundCap: 'PAY-12',
    payoutTimeout: 'PAY-13',
    payoutsHang: 'PAY-14',
    webhookWorker: 'PAY-15',
    statementFees: 'PAY-16',
    fxCache: 'PAY-17',
    currencyColumn: 'PAY-18',
    secondProcessor: 'PAY-19',
    rotateSecret: 'PAY-20',
    sftpHost: 'PAY-21',
    payoutTotals: 'PAY-22',
  };
  const task = async (key: string) => (await get(`/api/v1/tasks/${key}`, first.adminKey)).body;
  const requests = (body: { pullRequests: { number: number; state: string; how: string }[] }) =>
    body.pullRequests.map((pr) => ({ number: pr.number, state: pr.state, how: pr.how }));

  it('counts the added tasks in PAY', () => {
    expect(first.createdProjects).toEqual(
      expect.arrayContaining([
        { key: 'PAY', tasks: 22 },
        { key: 'WEB', tasks: 4 },
      ]),
    );
  });

  it('links PAY to its repository, checked and with close on merge', async () => {
    const { status, body } = await get('/api/v1/projects/PAY/repository', first.adminKey);
    expect(status).toBe(200);
    expect(body).toMatchObject({
      repository: 'https://github.com/northwind/payments',
      provider: 'github',
      connection: null,
      defaultBranch: 'main',
      closeOnMerge: true,
      mirrored: false,
      sync: { lastAt: expect.any(String), error: null },
    });
  });

  it('moves tasks through a merge, leaving one Done with open criteria', async () => {
    const merged = await task(keys.refundCap);
    expect(merged).toMatchObject({
      status: 'done',
      workBranch: 'claude/pay-refund-cap',
      mergedOpen: { openCriteria: 2, openDoneItems: 0 },
    });
    expect(requests(merged)).toEqual([{ number: 45, state: 'merged', how: 'branch' }]);
    const fees = await task(keys.statementFees);
    expect(fees).toMatchObject({ status: 'done', mergedOpen: null });
    expect(requests(fees)).toEqual([{ number: 46, state: 'merged', how: 'description' }]);
  });

  it('links by branch, by description and by hand, and moves only for open requests', async () => {
    const timeout = await task(keys.payoutTimeout);
    expect(timeout.status).toBe('in_review');
    expect(requests(timeout)).toEqual([{ number: 47, state: 'open', how: 'branch' }]);
    const hang = await task(keys.payoutsHang);
    expect(hang.status).toBe('in_review');
    expect(requests(hang)).toEqual([{ number: 47, state: 'open', how: 'description' }]);
    const draft = await task(keys.webhookWorker);
    expect(draft.status).toBe('in_progress');
    expect(requests(draft)).toEqual([{ number: 48, state: 'draft', how: 'branch' }]);
    const closed = await task(keys.fxCache);
    expect(closed.status).toBe('todo');
    expect(requests(closed)).toEqual([{ number: 44, state: 'closed', how: 'hand' }]);
  });

  it('names the host on the moves in history', async () => {
    const { body } = await get(`/api/v1/tasks/${keys.refundCap}/activity`, first.adminKey);
    const moves = body.items.filter(
      (entry: { changes: { field: string }[] }) => entry.changes[0]?.field === 'status',
    );
    expect(moves.map((entry: { cause: { event: string } | null }) => entry.cause?.event)).toEqual(
      expect.arrayContaining(['opened', 'merged']),
    );
    expect(moves.at(-1) ?? moves[0]).toMatchObject({ actor: null, system: { kind: 'git' } });
  });

  it('archives by hand and by the nightly job, out of the default list', async () => {
    const list = await get('/api/v1/tasks?project=PAY&archived=only&limit=50', first.adminKey);
    expect(list.body.items.map((item: { key: string }) => item.key).sort()).toEqual(
      [keys.currencyColumn, keys.rotateSecret, keys.secondProcessor].sort(),
    );
    const all = await get('/api/v1/tasks?project=PAY&limit=50', first.adminKey);
    expect(all.body.items.map((item: { key: string }) => item.key)).not.toContain(keys.rotateSecret);

    const byJob = await get(`/api/v1/tasks/${keys.rotateSecret}/activity`, first.adminKey);
    expect(byJob.body.items.find((entry: { type: string }) => entry.type === 'task.archived')).toMatchObject({
      actor: null,
      cause: { kind: 'archive', afterDays: 14 },
    });
    expect((await task(keys.currencyColumn)).archivedBy).toMatchObject({ id: first.admin.id });
    expect((await task(keys.secondProcessor)).archivedBy).toMatchObject({ id: first.agent.id });
  });

  it('has tasks waiting and ready to check again, the ready one in Home', async () => {
    const waiting = await get('/api/v1/tasks?project=PAY&checkAgain=waiting', first.adminKey);
    expect(waiting.body.items.map((item: { key: string }) => item.key)).toEqual([keys.sftpHost]);
    const ready = await get('/api/v1/tasks?project=PAY&checkAgain=ready', first.adminKey);
    expect(ready.body.items.map((item: { key: string }) => item.key)).toEqual([keys.payoutTotals]);
    const { items } = (await get(`/api/v1/tasks/${keys.payoutTotals}/timeline`, first.adminKey)).body;
    const notes = items.filter((item: { kind: string }) => item.kind === 'note');
    expect(notes).toHaveLength(1);
    expect(notes[0].body).toMatch(/^## How to check\n/);

    const home = await get('/api/v1/home', first.adminKey);
    const group = (key: string) =>
      home.body.groups
        .find((g: { key: string }) => g.key === key)
        ?.items.map((item: { task: { key: string } }) => item.task.key) ?? [];
    expect(group('checkAgain')).toEqual([keys.payoutTotals]);
    expect(group('mergedOpen')).toEqual([keys.refundCap]);
  });

  it('keeps archiving on for PAY and off for WEB', async () => {
    const projects = (await get('/api/v1/projects', first.adminKey)).body.items as {
      key: string;
      archiveAfterDays: number | null;
    }[];
    expect(projects.find((p) => p.key === 'PAY')?.archiveAfterDays).toBe(14);
    expect(projects.find((p) => p.key === 'WEB')?.archiveAfterDays).toBeNull();
  });

  it('gives each workspace one High and one Low project', async () => {
    const second = first.second as NonNullable<SeedResult['second']>;
    const levels = async (key: string) =>
      Object.fromEntries(
        ((await get('/api/v1/projects', key)).body.items as { key: string; priority: string }[]).map((p) => [
          p.key,
          p.priority,
        ]),
      );
    expect(await levels(first.adminKey)).toMatchObject({ PAY: 'high', WEB: 'low' });
    expect(await levels(second.adminKey)).toEqual({ PAY: 'high', BEN: 'low' });
  });
});

describe('dev seed with the Inbox sample', () => {
  let inboxDatabase: TestDatabase;
  let inboxCore: CoreContext;
  let seeded: SeedResult;

  beforeAll(async () => {
    inboxDatabase = await createTestDatabase({ prefix: 'pm_web_seed_inbox' });
    inboxDatabase.pool.on('error', () => {});
    inboxCore = {
      db: inboxDatabase.db,
      auth: createAuth({ db: inboxDatabase.db, secret: SECRET, baseUrl: ORIGIN }),
      publicUrl: ORIGIN,
    };
    // What scripts/dev-seed.ts passes by default, without the Backlog.md project.
    seeded = await seedDevData(inboxCore, {
      planning: true,
      dashboard: true,
      pullRequests: true,
      waves: true,
      inbox: true,
      secondWorkspace: true,
    });
  }, 120_000);

  afterAll(async () => {
    await inboxDatabase?.drop();
  });

  const ana = (): Actor => ({
    userId: seeded.admin.id,
    kind: 'person',
    workspaceId: seeded.workspaceId,
    role: 'owner',
    onBehalfOfId: null,
  });
  const claudeDev = (): Actor => ({
    userId: seeded.agent.id,
    kind: 'agent',
    workspaceId: seeded.workspaceId,
    role: 'member',
    onBehalfOfId: seeded.admin.id,
  });

  it('gives Ana 8 unread notifications in 6 rows, in Reddevs', async () => {
    expect(seeded.workspace).toMatchObject({ name: 'Reddevs' });
    const page = await listInbox(inboxCore, ana(), { tab: 'unread', limit: 100 });
    expect(page.unread).toBe(8);
    expect(page.items).toHaveLength(8);
    expect(new Set(page.items.map((item) => item.groupId)).size).toBe(6);
    expect(page.items.map((item) => item.kind).sort()).toEqual([
      'agent_finished',
      'assigned',
      'check_again',
      'due',
      'mention',
      'mention',
      'mention',
      'mention',
    ]);
    // review-bot's three mentions on one task fold into one row.
    const bot = page.items.filter((item) => item.actor?.name === 'review-bot');
    expect(bot).toHaveLength(3);
    expect(new Set(bot.map((item) => item.groupId)).size).toBe(1);
    expect(new Set(bot.map((item) => item.task.title))).toEqual(new Set(['Retry failed payouts']));
  });

  it('gives Ana 30 read notifications from the last two weeks', async () => {
    const page = await listInbox(inboxCore, ana(), { tab: 'all', limit: 100 });
    expect(page.nextCursor).toBeNull();
    expect(page.items.filter((item) => item.readAt != null)).toHaveLength(30);
    expect(page.items.filter((item) => item.readAt == null)).toHaveLength(8);
  });

  it('adds review-bot, acting for Tomás', async () => {
    const bot = await inboxDatabase.db.query.user.findFirst({
      columns: { kind: true, responsibleUserId: true },
      where: { name: 'review-bot' },
    });
    expect(bot).toEqual({ kind: 'agent', responsibleUserId: seeded.member?.id });
    expect(seeded.member).toMatchObject({ name: 'Tomás Berg' });
    const page = await listInbox(inboxCore, ana(), { tab: 'unread', limit: 100 });
    const mention = page.items.find((item) => item.actor?.name === 'review-bot');
    expect(mention?.onBehalfOf).toMatchObject({ id: seeded.member?.id, name: 'Tomás Berg' });
  });

  it('has one PAY task for each kind of status drift, in Home on Mine and Everyone', async () => {
    const seedHandle = createApiFetchHandler(inboxCore);
    const read = async (path: string) => {
      const response = await seedHandle(
        new Request(`${ORIGIN}${path}`, { headers: { authorization: `Bearer ${seeded.adminKey}` } }),
      );
      expect(response.status).toBe(200);
      // biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
      return (await response.json()) as any;
    };
    const expected = [
      ['Compare card processor fees for Q1', 'quiet'],
      ['Resend a payout receipt from the support page', 'settled'],
      ['Show the refund reason on the invoice', 'started'],
    ];
    type Row = { key: string; title: string; drift: { kind: string; since: string | null } };
    const rows: Row[] = (await read('/api/v1/tasks?drift=any')).items;
    expect(rows.map((task) => [task.title, task.drift.kind]).sort()).toEqual(expected);
    const quiet = rows.find((task) => task.drift.kind === 'quiet');
    const days = (Date.now() - Date.parse(quiet?.drift.since ?? '')) / 86_400_000;
    expect(Math.floor(days)).toBe(12);

    // The last tasks of PAY: the keys of the tasks before them don't move.
    const pay = seeded.createdProjects.find((project) => project.key === 'PAY');
    const last = [2, 1, 0].map((back) => `PAY-${(pay?.tasks as number) - back}`);
    expect(rows.map((task) => task.key).sort()).toEqual(last.sort());

    for (const tab of ['mine', 'everyone']) {
      const home = await read(`/api/v1/home?tab=${tab}`);
      const group = home.groups.find((item: { key: string }) => item.key === 'drift');
      const kinds = group.items.map((item: { reason: { drift: string } }) => item.reason.drift);
      expect(kinds, tab).toEqual(['settled', 'started', 'quiet']);
    }
  });

  it('ranks the projects: two in High whose positions sort tasks on Home, one in Low, one unranked', async () => {
    const seedHandle = createApiFetchHandler(inboxCore);
    const read = async (path: string, key: string) => {
      const response = await seedHandle(
        new Request(`${ORIGIN}/api/v1/${path}`, { headers: { authorization: `Bearer ${key}` } }),
      );
      expect(response.status).toBe(200);
      // biome-ignore lint/suspicious/noExplicitAny: response bodies are checked field by field
      return (await response.json()) as any;
    };
    const places = async (key: string) => {
      const { projects } = (await read('projects/ranking', key)) as ProjectRanking;
      return projects.map((project) => [project.key, project.priority, project.priorityPosition]);
    };
    expect(await places(seeded.adminKey)).toEqual([
      ['MOB', 'high', 0],
      ['PAY', 'high', 1],
      ['HLP', 'normal', null],
      ['WEB', 'low', 0],
    ]);
    // Nobody has ranked the projects of the second workspace.
    expect(await places((seeded.second as NonNullable<SeedResult['second']>).adminKey)).toEqual([
      ['PAY', 'high', null],
      ['BEN', 'low', null],
    ]);

    const { groups } = await read('home?tab=mine', seeded.adminKey);
    const assigned = groups.find((group: { key: string }) => group.key === 'assigned');
    const medium = (assigned.items as { task: { priority: string; project: { key: string } } }[])
      .filter(({ task }) => task.priority === 'medium')
      .map(({ task }) => task.project.key);
    expect(medium.slice(0, 3)).toEqual(['MOB', 'PAY', 'PAY']);
  });

  it('gives claude-dev one unread assignment', async () => {
    const page = await listInbox(inboxCore, claudeDev(), { tab: 'unread', limit: 100 });
    expect(page.unread).toBe(1);
    expect(page.items).toHaveLength(1);
    expect(page.items[0]).toMatchObject({
      kind: 'assigned',
      task: { title: 'Retry failed payouts' },
      actor: { id: seeded.admin.id },
    });
  });

  describe('usage', () => {
    let read: (path: string) => Promise<unknown>;
    const events: UsageEvent[] = [];

    beforeAll(async () => {
      const usage = createUsageRecorder(inboxDatabase.db, { enabled: true });
      const usageHandle = createApiFetchHandler({ ...inboxCore, usage });
      read = async (path) => {
        const response = await usageHandle(
          new Request(`${ORIGIN}/api/v1/usage/${path}`, {
            headers: { authorization: `Bearer ${seeded.adminKey}` },
          }),
        );
        expect(response.status).toBe(200);
        return response.json();
      };
      let cursor: string | null = null;
      do {
        const page = (await read(`events?limit=1000${cursor ? `&cursor=${cursor}` : ''}`)) as {
          items: UsageEvent[];
          nextCursor: string | null;
        };
        events.push(...page.items);
        cursor = page.nextCursor;
      } while (cursor);
      await usage.stop();
    });

    it('covers a month with every kind, by people and agents', () => {
      const days = (Date.now() - Date.parse(events[0]?.at ?? '')) / 86_400_000;
      expect(days).toBeGreaterThan(27);
      expect(days).toBeLessThan(30);
      expect(new Set(events.map((event) => event.kind))).toEqual(new Set(['view', 'ui', 'api', 'cli']));
      expect(new Set(events.map((event) => event.client))).toEqual(new Set(['browser', 'desktop', 'cli']));
      expect(new Set(events.map((event) => event.actorId)).size).toBe(4);
    });

    it("uses only the app's own routes, procedures, events and values", () => {
      const procedures = Object.entries(contract).flatMap(([group, procedure]) =>
        Object.keys(procedure).map((name) => `${group}.${name}`),
      );
      for (const { kind, name, route, props } of events) {
        if (route) expect(PAGE_ROUTES).toContain(route);
        if (kind === 'view') expect(PAGE_ROUTES).toContain(name);
        if (kind === 'api' && !name.startsWith('fn.')) expect(procedures).toContain(name);
        if (kind === 'ui') expect(isUsageUiValue(name as UsageUiEventName, props.value), name).toBe(true);
      }
    });

    it('gives the summary something in every section', async () => {
      const summary = (await read('summary')) as UsageSummary;
      expect(summary.screens.slowest[0]?.route).toBe('/w/$workspace/p/$projectKey/milestones/$milestoneId');
      expect(summary.interface.events.length).toBeGreaterThan(15);
      expect(summary.procedures.refusals).toEqual([
        { code: 'OPEN_ITEMS', procedure: 'tasks.update', count: expect.any(Number) },
        { code: 'WAVE_LOCKED', procedure: 'tasks.update', count: 3 },
      ]);
      expect(summary.cli).toMatchObject({
        unknownCommands: [{ name: 'comment', count: 5 }],
        unknownFlags: [{ command: 'tasks update', name: 'assign', count: 2 }],
        queued: 1,
        timedOut: 1,
      });
      expect(summary.repeatedReads).toMatchObject([{ actor: { name: 'review-bot' }, reads: 7 }]);
    });

    it('gives PAY tasks a history: long work, reviews sent back and one stuck task', async () => {
      const summary = (await read('summary')) as UsageSummary;
      const pay = summary.projects.find((project) => project.key === 'PAY');
      const work = pay?.statuses.find((row) => row.status === 'in_progress');
      expect(work?.intervals).toBeGreaterThan(50);
      expect(work?.p90Ms).toBeGreaterThan(10 * 3_600_000);
      expect(pay?.medianReviewWaitMs).toBeGreaterThan(3_600_000);
      expect(pay?.sentBack.some(({ times }) => times === 2)).toBe(true);
      // The quiet task of the drift sample.
      const last = seeded.createdProjects.find((project) => project.key === 'PAY')?.tasks;
      expect(pay?.stuck).toMatchObject([{ task: `PAY-${last}`, status: 'in_progress' }]);

      const lives = (await read(
        'lifecycle?project=PAY&milestone=Payouts%20v2&limit=200',
      )) as TaskLifecyclePage;
      const finished = lives.items.filter((life) => life.outcome === 'done');
      expect(finished).toHaveLength(11);
      for (const { key, intervals } of finished) {
        expect(intervals.at(0)?.status, key).toBe('todo');
        expect(intervals.at(-1), key).toMatchObject({ status: 'done', by: 'person', to: null });
      }
      // One sat In progress for almost three days.
      const longest = Math.max(...finished.map((life) => life.msByStatus.in_progress ?? 0));
      expect(longest).toBe(68 * 3_600_000);
      const byAgent = finished.find((life) => life.intervals[1]?.by === 'agent');
      expect(byAgent?.intervals[1]?.usage).toMatchObject({
        machines: ['claude-dev-laptop'],
        branches: ['claude/payouts-v2'],
      });
      expect(byAgent?.intervals[1]?.usage?.apiCalls).toBeGreaterThan(4);
    });
  });
});
