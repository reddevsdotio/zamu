// Text search, status drift and tasks from a file, end to end. An agent creates a small plan from one JSON
// file with `zamu tasks create --from`: a subtask and a blocker that name other entries, placed in the waves of
// a milestone. A file with one bad entry, from the CLI and over the API, creates nothing and names the entry.
// `zamu search` finds a task by a word that is only in its description. Then three statuses fall behind the
// work (settled, started and quiet, the last one moved back in the database): the update prints its hint,
// `zamu tasks list --drift` gives the reason of each, and Home shows them under "Status out of date" on Mine
// and Everyone without counting them, until the task moves on.
//
// The tests build on each other, so they share one page and run in order.
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { createCli, parseJson } from './cli';
import { sql } from './jobs';
import { addAgent, api, collectPageErrors, openHomeGroup, settle, signInAsAdmin, w } from './session';
import { baseURL } from './stack';

const project = { name: 'Reconciliation', key: 'REC' };
const agentName = 'recon-agent';
const milestone = 'Bank files v2';
/** The batch file: REC-1 to REC-4 in this order. "quokka" is in one description and nowhere else. */
const plan = {
  project: project.key,
  tasks: [
    {
      title: 'Empty state of the mismatch list',
      parent: 'mismatches',
      criteria: ['Shown when every line matches', 'Links to the bank file'],
    },
    {
      ref: 'parser',
      title: 'Parse the new bank file',
      description: 'The bank calls the trailing checksum line the quokka line.',
      priority: 'high',
      milestone,
      wave: 1,
      labels: ['import'],
      criteria: ['Every line of the sample file is read', 'A bad checksum fails the file'],
    },
    {
      ref: 'mismatches',
      title: 'List of mismatched lines',
      milestone,
      wave: 'W2',
      blockedBy: ['parser'],
      criteria: ['The list names the line and the amount', 'Sorted by amount'],
    },
    { title: 'Ask the bank for a larger sample' },
  ],
};
const [empty, parser, mismatches, sample] = ['REC-1', 'REC-2', 'REC-3', 'REC-4'] as const;

interface TaskShape {
  key: string;
  title: string;
  status: string;
  parent: { key: string } | null;
  blockedBy: ({ key: string } | null)[];
  wave: { number: number; name: string } | null;
}
interface ListPage {
  items: { key: string; title: string; drift: { kind: string; since: string | null } | null }[];
}
interface Batch {
  project: string;
  dryRun: boolean;
  tasks: { ref: string | null; key: string | null; title: string }[];
}
interface Home {
  counts: { mine: number; everyone: number; agents: number };
  groups: {
    key: string;
    total: number;
    items: { task: { key: string }; reason: { kind: string; drift?: string } }[];
  }[];
}

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let folder = '';
const pageErrors: string[] = [];
const cli = createCli();

/** zamu as the agent; the text it prints. Fails the test on a non-zero exit code. */
function text(...args: string[]): string {
  const result = cli.run(args, {}, { cwd: folder });
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return result.stdout;
}

/** The same with --json: the data of the result. */
function data<T>(schema: string, ...args: string[]): T {
  const result = cli.run([...args, '--json'], {}, { cwd: folder });
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return parseJson<T>(result, schema);
}

/** Keys of `zamu tasks list` (or another command that lists) with these arguments. */
function keys(...args: string[]): string[] {
  return data<ListPage>('zamu.v1.tasks.list', ...args)
    .items.map((item) => item.key)
    .sort();
}

function home(tab: 'mine' | 'everyone'): Promise<Home> {
  return api<Home>(page.request, 'GET', `/home?tab=${tab}&project=${project.key}`);
}

/** The project's drifting tasks on a tab as [key, kind], in the order Home shows them. */
async function drifting(tab: 'mine' | 'everyone'): Promise<[string, string | undefined][]> {
  const group = (await home(tab)).groups.find((item) => item.key === 'drift');
  return (group?.items ?? []).map((item) => [item.task.key, item.reason.drift]);
}

test.beforeAll(async ({ browser }) => {
  folder = mkdtempSync(join(tmpdir(), 'zamu-e2e-m10-'));
  context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  page = await context.newPage();
  collectPageErrors(page, pageErrors);
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object pattern as the first argument.
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus && page) {
    await testInfo.attach('page at failure', { body: await page.screenshot(), contentType: 'image/png' });
  }
});

test.afterAll(async () => {
  await context?.close();
  cli.dispose();
  if (folder) rmSync(folder, { recursive: true, force: true });
});

test('an agent creates a plan of tasks from one file, after a dry run', async () => {
  await signInAsAdmin(page);
  await api(page.request, 'POST', '/projects', project);
  const key = await addAgent(page, agentName, [project.key]);
  text('login', '--key', key, '--url', baseURL);
  text('milestones', 'create', milestone, '--project', project.key);
  text('waves', 'add', milestone, 'Import', '--project', project.key);
  text('waves', 'add', milestone, 'Screens', '--project', project.key);

  writeFileSync(join(folder, 'tasks.json'), JSON.stringify(plan));
  const checked = text('tasks', 'create', '--from', 'tasks.json', '--dry-run');
  expect(checked).toContain('tasks.json is valid: 4 tasks for REC. Nothing was created.');
  expect(keys('tasks', 'list', '--project', project.key)).toEqual([]);

  const created = data<Batch>('zamu.v1.tasks.batch', 'tasks', 'create', '--from', 'tasks.json');
  expect(created).toEqual({
    project: project.key,
    dryRun: false,
    tasks: [
      { ref: null, key: empty, title: plan.tasks[0]?.title },
      { ref: 'parser', key: parser, title: plan.tasks[1]?.title },
      { ref: 'mismatches', key: mismatches, title: plan.tasks[2]?.title },
      { ref: null, key: sample, title: plan.tasks[3]?.title },
    ],
  });
  const show = (task: string) => data<{ task: TaskShape }>('zamu.v1.tasks.show', 'tasks', 'show', task).task;
  expect(show(empty)).toMatchObject({ status: 'todo', parent: { key: mismatches }, wave: null });
  expect(show(parser)).toMatchObject({ blockedBy: [], wave: { number: 1, name: 'Import' } });
  expect(show(mismatches)).toMatchObject({
    blockedBy: [{ key: parser }],
    wave: { number: 2, name: 'Screens' },
  });
});

test('a file with one bad entry creates nothing and names the entry', async () => {
  const before = keys('tasks', 'list', '--project', project.key);
  const bad = { project: project.key, tasks: [{ title: 'Fine' }, { title: 'Lost', parent: 'REC-999' }] };
  const refused = cli.run(
    ['tasks', 'create', '--from', '-'],
    {},
    { input: JSON.stringify(bad), cwd: folder },
  );
  expect(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect(refused.stderr).toContain('The file on stdin was refused. Nothing was created.');
  expect(refused.stderr).toContain('Task 2 "Lost", parent: Task REC-999 not found');

  // The API gives the path of the entry, counted from 0.
  const response = await page.request.post('/api/v1/tasks/batch', { data: bad });
  expect(response.status()).toBe(422);
  expect(await response.json()).toMatchObject({
    code: 'UNPROCESSABLE_CONTENT',
    issues: [{ path: 'tasks[1].parent', message: 'Task REC-999 not found' }],
  });

  // An agent can't start a task of a locked wave this way either.
  const early = {
    project: project.key,
    tasks: [{ title: 'Too early', milestone, wave: 2, status: 'in_progress' }],
  };
  const locked = cli.run(
    ['tasks', 'create', '--from', '-', '--json'],
    {},
    { input: JSON.stringify(early), cwd: folder },
  );
  expect(locked.code, locked.stdout + locked.stderr).toBe(1);
  expect(parseJson<{ code: string; issues: { path: string }[] }>(locked, 'zamu.v1.error')).toMatchObject({
    code: 'WAVE_LOCKED',
    issues: [{ path: 'tasks[0].status' }],
  });
  expect(keys('tasks', 'list', '--project', project.key)).toEqual(before);
});

test('zamu search finds a word that is only in a description', async () => {
  expect(keys('search', 'QUOKKA')).toEqual([parser]);
  expect(keys('tasks', 'list', '--search', 'the quokka line', '--project', project.key)).toEqual([parser]);
  expect(text('search', 'quokka')).toContain('Parse the new bank file');
  expect(text('search', 'wombat')).toContain(
    'No tasks match "wombat" in any project you can read in this workspace.',
  );
});

test('an update prints the checklist and a hint when the status falls behind', async () => {
  const started = text('tasks', 'update', empty, '--assignee', 'me', '--check-ac', '1');
  expect(started).toContain('[x] 1  Shown when every line matches');
  expect(started).toContain(`Hint: ${empty} is still Todo. Add --status in_progress when you start it.`);

  text('tasks', 'update', parser, '--assignee', 'me', '--status', 'in_progress');
  const settled = text('tasks', 'update', parser, '--check-ac', '1,2');
  expect(settled).toContain(
    `Hint: every item of ${parser} is settled. Move it to In review with --status in_review.`,
  );

  const brief = text('show', parser, '--brief');
  expect(brief).toContain('Acceptance criteria  2 of 2 settled');
  expect(brief).not.toContain('quokka');
});

test('zamu tasks list --drift lists the three kinds with their reason', async () => {
  text('tasks', 'update', sample, '--assignee', 'me', '--status', 'in_progress');
  expect(keys('tasks', 'list', '--project', project.key, '--drift', 'quiet')).toEqual([]);
  // Only time makes a task quiet, so the database moves its last change back.
  sql(
    `update task set updated_at = now() - interval '12 days 3 hours' where number = 4 ` +
      `and project_id in (select id from project where key = '${project.key}')`,
  );

  const list = text('tasks', 'list', '--project', project.key, '--drift');
  const line = (key: string) => list.split('\n').find((row) => row.startsWith(`${key} `)) ?? '';
  expect(list.split('\n')[0]).toContain('DRIFT');
  expect(line(parser)).toContain('all items settled');
  expect(line(empty)).toContain('started, still Todo');
  expect(line(sample)).toContain('quiet 12 d');
  expect(line(mismatches)).toBe('');
  expect(keys('tasks', 'list', '--project', project.key, '--drift', 'settled,quiet')).toEqual([
    parser,
    sample,
  ]);
  expect(keys('tasks', 'list', '--mine', '--drift', 'started')).toEqual([empty]);
});

for (const tab of ['mine', 'everyone'] as const) {
  test(`Home shows Status out of date on ${tab === 'mine' ? 'Mine' : 'Everyone'} and leaves it out of the count`, async () => {
    // The agent's tasks are its person's to correct. Settled comes first, the quickest to fix.
    expect(await drifting(tab)).toEqual([
      [parser, 'settled'],
      [empty, 'started'],
      [sample, 'quiet'],
    ]);
    const { counts, groups } = await home(tab);
    const others = groups.filter((item) => item.key !== 'drift' && item.key !== 'assigned');
    expect(counts[tab]).toBe(others.reduce((sum, item) => sum + item.total, 0));

    await page.goto(w(`/?tab=${tab}&project=${project.key}`));
    await settle(page);
    const group = await openHomeGroup(page, 'Status out of date');
    const row = (key: string) => group.locator(`a[data-task-key="${key}"]`);
    await expect(row(parser)).toContainText('All items settled');
    await expect(row(empty)).toContainText('Started, still Todo');
    await expect(row(sample)).toContainText('Quiet for 12 days');
  });
}

test('a task leaves the group when its status moves on', async () => {
  text(
    'tasks',
    'update',
    parser,
    '--final-summary',
    'The parser reads the new file.',
    '--status',
    'in_review',
  );
  text('tasks', 'update', empty, '--status', 'in_progress');
  // A note touches the task as a change does.
  text('notes', 'add', sample, 'The bank sends the sample on Monday');
  expect(await drifting('everyone')).toEqual([]);
  await page.goto(w(`/?tab=mine&project=${project.key}`));
  await settle(page);
  await expect(page.getByRole('region', { name: /^Needs your review \d+/ })).toBeVisible();
  await expect(page.getByRole('region', { name: /^Status out of date/ })).toHaveCount(0);
});

test('no page errors during the flow', () => {
  expect(pageErrors).toEqual([]);
});
