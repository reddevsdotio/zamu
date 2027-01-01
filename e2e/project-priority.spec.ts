// Project priority end to end (M12): the owner sets a level in a project's General settings, and Home's Assigned
// group follows the order: Urgent and High tasks of any project first, then the other tasks by their project's
// level, then their own priority, and the due date last. Urgent and High rows show their mark. `zamu tasks list`
// prints the same order. A member reads the level as text, and a member's API key is refused with 403 (exit code
// 4 in `zamu`) without saving any field of the request. The tests build on each other, so they share one page and
// run in order. Home is filtered to this spec's projects, as the other specs give the same person tasks too.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { createCli, parseJson } from './cli';
import {
  api,
  collectPageErrors,
  createOwnKey,
  joinAsMember,
  openHomeGroup,
  settle,
  signInAsAdmin,
  w,
} from './session';
import { baseURL } from './stack';

const treasury = { name: 'Treasury', key: 'TRY' };
const handbook = { name: 'Handbook', key: 'HBK' };
const newsletter = { name: 'Newsletter', key: 'NWS' };
const projects = [treasury, handbook, newsletter];
/** A member of the workspace who is neither owner nor admin. */
const omar = { name: 'Omar Haddad', email: 'omar@example.com', password: 'omar-password-1234' };
const refusal = "Only owners and admins set a project's priority";

/** `days` from today as YYYY-MM-DD in UTC, the server's time zone. */
function day(days: number): string {
  const date = new Date();
  date.setUTCDate(date.getUTCDate() + days);
  return date.toISOString().slice(0, 10);
}

/** In the order they are created; all of them are the owner's. */
const tasks = [
  { project: 'HBK', key: 'HBK-1', title: 'Rewrite the onboarding page', priority: 'medium' },
  { project: 'HBK', key: 'HBK-2', title: 'Restore the emergency contacts', priority: 'urgent' },
  {
    project: 'NWS',
    key: 'NWS-1',
    title: 'Close the open redirect in the unsubscribe link',
    priority: 'high',
  },
  {
    project: 'NWS',
    key: 'NWS-2',
    title: 'Plan the spring issue',
    priority: 'medium',
    dueDate: day(20),
  },
  { project: 'TRY', key: 'TRY-1', title: 'Tidy the payout report', priority: 'low' },
  { project: 'TRY', key: 'TRY-2', title: 'Reconcile the bank fees', priority: 'medium' },
];

/** Every project Normal: by task priority, then the due date, then the newest update. */
const allNormal = ['HBK-2', 'NWS-1', 'NWS-2', 'TRY-2', 'HBK-1', 'TRY-1'];
/** Treasury High and Newsletter Low: the dated task of the Low project comes last. */
const byLevel = ['HBK-2', 'NWS-1', 'TRY-2', 'TRY-1', 'HBK-1', 'NWS-2'];

interface Project {
  key: string;
  description: string | null;
  priority: string;
}

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let memberContext: BrowserContext | undefined;
let memberPage: Page;
let memberKey = '';
const pageErrors: string[] = [];
const cli = createCli();

async function projectOf(key: string): Promise<Project> {
  return api<Project>(page.request, 'GET', `/projects/${key}`);
}

/** Opens Home for this spec's projects and returns the open Assigned to you group. */
async function openAssigned() {
  await page.goto(w(`/?project=${projects.map((project) => project.key).join(',')}`));
  await settle(page);
  return openHomeGroup(page, 'Assigned to you');
}

/** The task keys of a group's rows, top to bottom. */
function keysOf(group: Awaited<ReturnType<typeof openAssigned>>): Promise<(string | null)[]> {
  return group
    .locator('a[data-task-key]')
    .evaluateAll((rows) => rows.map((row) => row.getAttribute('data-task-key')));
}

/** The Priority select of the General form; its name holds the level it shows. */
function prioritySelect() {
  return page.getByRole('button', { name: /Priority/ });
}

/** Sets a project's level in its General settings, as the owner. */
async function setLevel(project: { key: string }, level: 'High' | 'Low'): Promise<void> {
  await page.goto(w(`/p/${project.key}/settings`));
  await settle(page);
  await expect(prioritySelect()).toContainText('Normal');
  await prioritySelect().click();
  await page.getByRole('option', { name: level }).click();
  await page.getByRole('button', { name: 'Save changes' }).click();
  await expect(page.getByText('Saved.')).toBeVisible();

  await page.reload();
  await settle(page);
  await expect(prioritySelect()).toContainText(level);
  expect((await projectOf(project.key)).priority).toBe(level.toLowerCase());
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  page = await context.newPage();
  collectPageErrors(page, pageErrors);
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object pattern as the first argument.
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus) {
    await testInfo.attach('page at failure', { body: await page.screenshot(), contentType: 'image/png' });
  }
});

test.afterAll(async () => {
  await memberContext?.close();
  await context?.close();
  cli.dispose();
});

test('new projects are Normal, and Assigned sorts by task priority before the due date', async () => {
  await signInAsAdmin(page);
  const me = await api<{ user: { id: string } }>(page.request, 'GET', '/me');
  for (const project of projects) {
    expect((await api<Project>(page.request, 'POST', '/projects', project)).priority).toBe('normal');
  }
  for (const { key, ...task } of tasks) {
    const created = await api<{ key: string }>(page.request, 'POST', '/tasks', {
      ...task,
      status: 'todo',
      assignee: me.user.id,
    });
    expect(created.key).toBe(key);
  }

  const assigned = await openAssigned();
  await expect(assigned).toContainText('By priority, then due date');
  expect(await keysOf(assigned)).toEqual(allNormal);
});

test('the owner sets levels in General settings, and Assigned follows the order', async () => {
  await setLevel(treasury, 'High');
  await setLevel(newsletter, 'Low');
  expect(await keysOf(await openAssigned())).toEqual(byLevel);
});

test('Urgent and High rows show their mark, the others none', async () => {
  const assigned = await openAssigned();
  const marks = (key: string) =>
    assigned.locator(`a[data-task-key="${key}"]`).getByRole('img', { name: /^Priority: / });
  await expect(marks('HBK-2')).toHaveAccessibleName('Priority: Urgent');
  await expect(marks('NWS-1')).toHaveAccessibleName('Priority: High');
  for (const key of ['TRY-1', 'TRY-2', 'HBK-1', 'NWS-2']) await expect(marks(key), key).toHaveCount(0);
});

test('a member reads the level as text, and their key gets 403 on a change', async ({ browser }) => {
  memberPage = await joinAsMember(browser, page, omar);
  memberContext = memberPage.context();
  memberKey = await createOwnKey(memberPage, 'omar-script');

  await memberPage.goto(w(`/p/${treasury.key}/settings`));
  await settle(memberPage);
  await expect(memberPage.getByText(/^Owners and admins set the priority\./)).toBeVisible();
  await expect(memberPage.getByRole('button', { name: /Priority/ })).toHaveCount(0);

  // The refused request saves none of its fields. Without the level the same key may change the project.
  const patch = (body: unknown) =>
    fetch(`${baseURL}/api/v1/projects/${newsletter.key}`, {
      method: 'PATCH',
      headers: { authorization: `Bearer ${memberKey}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  const refused = await patch({ priority: 'high', description: 'Monthly' });
  expect(refused.status).toBe(403);
  expect(((await refused.json()) as { detail: string }).detail).toBe(refusal);
  expect(await projectOf(newsletter.key)).toMatchObject({ priority: 'low', description: null });
  expect((await patch({ description: 'Monthly' })).status).toBe(200);
});

test('zamu: a member is refused with exit code 4, and the lists follow the levels', async () => {
  const env = { ZAMU_URL: baseURL, ZAMU_KEY: memberKey };
  const refused = cli.run(['projects', 'update', newsletter.key, '--priority', 'high'], env);
  expect(refused.code, refused.stdout + refused.stderr).toBe(4);
  expect(refused.stderr).toContain(refusal);
  expect((await projectOf(newsletter.key)).priority).toBe('low');

  const keys = projects.map((project) => project.key);
  const list = cli.run(['tasks', 'list', '--project', keys.join(','), '--json'], env);
  expect(list.code, list.stdout + list.stderr).toBe(0);
  const { items } = parseJson<{ items: { key: string; project: { key: string; priority: string } }[] }>(
    list,
    'zamu.v1.tasks.list',
  );
  expect(items.map((item) => item.key)).toEqual(byLevel);
  expect(items.find((item) => item.key === 'TRY-1')?.project.priority).toBe('high');

  const all = cli.run(['projects', 'list', '--json'], env);
  expect(all.code, all.stdout + all.stderr).toBe(0);
  const order = parseJson<{ items: Project[] }>(all, 'zamu.v1.projects.list').items.map((item) => item.key);
  expect(order.filter((key) => keys.includes(key))).toEqual([treasury.key, handbook.key, newsletter.key]);
});

test('no page errors during the flow', () => {
  expect(pageErrors).toEqual([]);
});
