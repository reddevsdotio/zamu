// Text search, status drift and tasks from a file, end to end. An agent creates a small plan from one JSON
// file with `zamu tasks create --from`: a subtask and a blocker that name other entries, placed in the waves of
// a milestone. A file with one bad entry, from the CLI and over the API, creates nothing and names the entry.
// `zamu search` finds a task by a word that is only in its description. Then three statuses fall behind the
// work (settled, started and quiet, the last one moved back in the database): the update prints its hint,
// `zamu tasks list --drift` gives the reason of each, and Home shows them under "Status out of date" on Mine
// and Everyone without counting them, until the task moves on.
//
// Then a second agent, with a key for the whole workspace, creates a project from a fresh clone with `zamu
// projects create --link --agents` and is refused what it can't have. The nightly job of docs/backlog-md.md
// runs as written there, against a bare remote: it commits and pushes the copy when `--check` says behind, and
// stops when the check fails. Last, a sweep finds a task whose check-again day has come and its note.
//
// The tests build on each other, so they share one page and run in order.
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { createCli, parseJson } from './cli';
import { createGitRepo } from './git-repo';
import { sql } from './jobs';
import { addAgent, api, collectPageErrors, openHomeGroup, settle, signInAsAdmin, w } from './session';
import { baseURL, cliPath, repoRoot } from './stack';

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

// ---------------------------------------------------------------------------
// A project from a clone, the nightly copy and the sweep
// ---------------------------------------------------------------------------

const created = { name: 'Capture Intake', key: 'CIN' };
const setup = createCli();
let clone: ReturnType<typeof createGitRepo> | undefined;
let scratch = '';
/** The key of the agent that covers the whole workspace. */
let setupKey = '';

/** Adds an agent whose key covers the whole workspace, which creating projects takes. */
async function addWorkspaceAgent(name: string): Promise<string> {
  await page.goto(w('/settings/members'));
  await settle(page);
  await page.getByRole('button', { name: 'Add agent' }).click();
  const dialog = page.getByRole('dialog', { name: 'Add agent' });
  await dialog.getByLabel('Name', { exact: true }).fill(name);
  await dialog.getByRole('radio', { name: /Whole workspace/ }).check({ force: true });
  await dialog.getByRole('radio', { name: /Read and write/ }).check({ force: true });
  await dialog.getByRole('button', { name: /Create agent/ }).click();
  const reveal = page.getByRole('alertdialog');
  await expect(reveal).toContainText(`Key created for ${name}`);
  await reveal.getByRole('button', { name: 'Copy API key' }).click();
  const key = await page.evaluate(() => navigator.clipboard.readText());
  await reveal.getByRole('button', { name: 'I copied the key' }).click();
  return key;
}

/** zamu as the workspace-wide agent, in the clone. */
function inClone(...args: string[]) {
  return setup.run(args, {}, { cwd: clone?.dir });
}

/** The same; fails the test on a non-zero exit code. */
function inCloneOk(...args: string[]): string {
  const result = inClone(...args);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return result.stdout;
}

test.afterAll(() => {
  setup.dispose();
  clone?.remove();
  if (scratch) rmSync(scratch, { recursive: true, force: true });
});

test('zamu projects create sets a project up from a clone, or says why not', async () => {
  setupKey = await addWorkspaceAgent('setup-agent');
  clone = createGitRepo('main');
  expect(setup.run(['login', '--key', setupKey, '--url', baseURL]).code).toBe(0);

  // Without a remote --link fails before anything is created.
  const create = ['projects', 'create', created.key, created.name, '--link', '--agents'];
  const unlinked = inClone(...create);
  expect(unlinked.code).toBe(1);
  expect(unlinked.stderr).toContain('This clone has no git remote to link.');

  clone.git(['remote', 'add', 'origin', 'git@git.example.test:northwind/capture.git']);
  const out = inCloneOk(...create);
  expect(out).toContain(`${created.key}  ${created.name}`);
  expect(out).toContain('git.example.test/northwind/capture');
  expect(out).toContain(`Created AGENTS.md with zamu instructions for ${created.key}.`);
  const settings = w(`/p/${created.key}/settings/repository`);
  expect(out.trimEnd().split('\n').at(-1)).toContain(
    `an owner or admin sets one up here: ${baseURL}${settings}`,
  );
  expect(out).not.toContain('/api/webhooks/');
  expect(readFileSync(join(clone.dir, 'AGENTS.md'), 'utf8')).toContain(`project ${created.key}. zamu picks`);
  // The address it names is the page with the webhook.
  await page.goto(settings);
  await settle(page);
  await expect(page.getByText(/Issue a secret/).first()).toBeVisible();

  const taken = inClone('projects', 'create', created.key, 'Again');
  expect(taken.code).toBe(1);
  expect(taken.stderr).toContain(`Project key ${created.key} is already used in this workspace`);
  const linked = inClone('projects', 'create', 'CIT', 'Again', '--link');
  expect(linked.code).toBe(1);
  expect(linked.stderr).toContain(
    `${created.name} (${created.key}) already uses git.example.test/northwind/capture.`,
  );
  // The first agent's key covers one project.
  const forbidden = cli.run(['projects', 'create', 'CIT', 'Again'], {}, { cwd: folder });
  expect(forbidden.code).toBe(4);
  expect(forbidden.stderr).toContain('Creating projects needs a key with write access to all projects');
});

test('the nightly job of the docs commits and pushes the copy only when --check says behind', () => {
  if (!clone) throw new Error('no clone');
  const { dir, git } = clone;
  scratch = mkdtempSync(join(tmpdir(), 'zamu-e2e-nightly-'));
  // Pushes go to a bare repository; zamu still reads the project's remote from origin.
  const bare = join(scratch, 'remote.git');
  execFileSync('git', ['init', '--quiet', '--bare', '--initial-branch', 'main', bare]);
  git(['config', `url.${bare}.insteadOf`, 'git@git.example.test:northwind/capture.git']);
  git(['config', 'user.name', 'Nightly job']);
  git(['config', 'user.email', 'nightly@example.com']);
  // git remote get-url answers with the address after insteadOf, so the clone names its project in a file.
  clone.commit('Set the copy up', {
    '.zamu.json': `{ "project": "${created.key}" }\n`,
    'backlog/config.yml': 'task_prefix: "cin"\n',
    'backlog/completed/cin-900 - Old.md': 'An old copy.\n',
  });
  git(['push', '--quiet', '-u', 'origin', 'main']);

  const docs = readFileSync(join(repoRoot, 'docs', 'backlog-md.md'), 'utf8');
  const script = /```sh\n(#!\/bin\/sh\n[\s\S]*?)```/.exec(docs)?.[1];
  if (!script) throw new Error('docs/backlog-md.md has no script');
  const job = join(scratch, 'zamu-export.sh');
  writeFileSync(job, script);
  const bin = join(scratch, 'bin');
  mkdirSync(bin);
  writeFileSync(join(bin, 'zamu'), `#!/bin/sh\nexec "${process.execPath}" "${cliPath}" "$@"\n`);
  for (const file of [job, join(bin, 'zamu')]) chmodSync(file, 0o755);
  const configHome = join(scratch, 'home');
  const nightly = (env: Record<string, string> = {}) =>
    spawnSync(job, [dir], {
      encoding: 'utf8',
      env: {
        PATH: `${bin}:${process.env.PATH}`,
        HOME: configHome,
        XDG_CONFIG_HOME: configHome,
        XDG_STATE_HOME: configHome,
        ZAMU_URL: baseURL,
        ZAMU_KEY: setupKey,
        ...env,
      },
    });
  const pushed = () => execFileSync('git', ['-C', bare, 'log', '--format=%s', 'main'], { encoding: 'utf8' });
  const files = () =>
    execFileSync('git', ['-C', bare, 'ls-tree', '-r', '--name-only', 'main'], { encoding: 'utf8' });

  inCloneOk('tasks', 'create', 'First capture');
  writeFileSync(join(dir, 'left-alone.txt'), 'Not part of the copy.\n');
  expect(inClone('backlog', 'export', '--check').code).toBe(8);
  const first = nightly();
  expect(first.status, first.stdout + first.stderr).toBe(0);
  expect(pushed().split('\n')[0]).toBe('chore(backlog): nightly export');
  expect(files()).toContain('backlog/tasks/cin-1 - First-capture.md');
  expect(files()).not.toContain('cin-900');
  expect(files()).not.toContain('left-alone.txt');

  // Nothing changed: no commit.
  expect(inClone('backlog', 'export', '--check').code).toBe(0);
  const before = pushed();
  const second = nightly();
  expect(second.status, second.stdout + second.stderr).toBe(0);
  expect(pushed()).toBe(before);

  // The server is away: the job stops with the check's exit code and commits nothing.
  inCloneOk('tasks', 'create', 'Second capture');
  const failed = nightly({ ZAMU_URL: 'http://127.0.0.1:9' });
  expect(failed.status).toBe(5);
  expect(failed.stderr).toContain('The check failed with exit code 5, so nothing was exported.');
  expect(pushed()).toBe(before);

  // The branch moved elsewhere in the meantime: the job fast-forwards first, then exports.
  const other = join(scratch, 'other');
  execFileSync('git', ['clone', '--quiet', bare, other]);
  writeFileSync(join(other, 'README.md'), 'Capture\n');
  const identity = ['-c', 'user.name=o', '-c', 'user.email=o@example.com'];
  execFileSync('git', ['-C', other, 'add', 'README.md']);
  execFileSync('git', ['-C', other, ...identity, 'commit', '--quiet', '-m', 'Add a readme']);
  execFileSync('git', ['-C', other, 'push', '--quiet']);
  const third = nightly();
  expect(third.status, third.stdout + third.stderr).toBe(0);
  expect(pushed().split('\n').slice(0, 2)).toEqual(['chore(backlog): nightly export', 'Add a readme']);
  expect(files()).toContain('cin-2 - Second-capture.md');
});

test('a sweep finds the task whose day has come and reads how to check it', () => {
  const task = parseJson<TaskShape>(
    inClone('tasks', 'create', 'Watch a week of captures', '--ac', 'Seven captures', '--json'),
    'zamu.v1.tasks.create',
  ).key;
  inCloneOk('tasks', 'update', task, '--check-again', '2026-01-05', '--reason', 'A week of captures');
  inCloneOk('notes', 'add', task, 'The job is installed');
  inCloneOk('notes', 'add', task, '## How to check\n\nCount the captures. Limits: read only.');

  const list = inCloneOk('tasks', 'list', '--ready-to-check').split('\n');
  const row = list.findIndex((line) => line.startsWith(`${task} `));
  expect(list[row + 1]).toBe('  2026-01-05: A week of captures');
  const notes = inCloneOk('tasks', 'show', task, '--section', 'notes', '--newest-first');
  expect(notes.indexOf('How to check')).toBeGreaterThan(0);
  expect(notes.indexOf('How to check')).toBeLessThan(notes.indexOf('The job is installed'));
  expect(inCloneOk('instructions', 'checking')).toContain('zamu tasks list --ready-to-check');

  inCloneOk('tasks', 'update', task, '--check-ac', '1', '--no-check-again', '--append-notes', 'Seven of 7');
  expect(inCloneOk('tasks', 'list', '--ready-to-check')).not.toContain(task);
});

test('no page errors during the flow', () => {
  expect(pageErrors).toEqual([]);
});
