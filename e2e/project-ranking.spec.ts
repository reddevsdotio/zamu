// The Projects page in workspace settings end to end (M12): the owner moves a project across a line with the
// keyboard, and the project keeps its level and its number after a reload. Swapping two ranked projects of one
// level swaps their Medium tasks on Home and in the task list, while a Low task of the first project stays below
// both. The preview beside the list shows the swap before the drop. A member reads the same list without handles,
// and the API refuses their PUT with 403. A ranking moves every project of a workspace, so the spec works in a
// workspace of its own and deletes it at the end: Home keeps its order for the other specs. The tests build on
// each other, so they share one page and run in order.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import {
  api,
  collectPageErrors,
  joinAsMember,
  openHomeGroup,
  settle,
  signInAsAdmin,
  w,
  workspaceHomeURL,
} from './session';
import { baseURL } from './stack';

const workspace = { name: 'Ranking Lab', slug: 'ranking-lab' };
const atlas = { name: 'Atlas', key: 'ATL' };
const beacon = { name: 'Beacon', key: 'BCN' };
const comet = { name: 'Comet', key: 'CMT' };
const projects = [atlas, beacon, comet];
/** A member of the workspace who is neither owner nor admin. */
const ida = { name: 'Ida Falk', email: 'ida@example.com', password: 'ida-password-12345' };
const refusal = "Only owners and admins set a project's priority";

/** In the order they are created; all of them are the owner's and have no due date. */
const tasks = [
  { project: 'ATL', key: 'ATL-1', title: 'Draw the coast line', priority: 'medium' },
  { project: 'BCN', key: 'BCN-1', title: 'Replace the lamp', priority: 'medium' },
  { project: 'BCN', key: 'BCN-2', title: 'Paint the railing', priority: 'low' },
  { project: 'CMT', key: 'CMT-1', title: 'Predict the next pass', priority: 'medium' },
];

interface Ranking {
  projects: { key: string; priority: string; priorityPosition: number | null }[];
  canEdit: boolean;
}

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let memberContext: BrowserContext | undefined;
const pageErrors: string[] = [];

/** Each project with its level and position, in the API's order. */
async function places(): Promise<[string, string, number | null][]> {
  const ranking = await api<Ranking>(page.request, 'GET', '/projects/ranking', undefined, {
    workspace: workspace.slug,
  });
  return ranking.projects.map((project) => [project.key, project.priority, project.priorityPosition]);
}

async function openProjects(target: Page = page): Promise<void> {
  await target.goto(w('/settings/projects', workspace.slug));
  await settle(target);
  await expect(target.getByRole('heading', { level: 1, name: 'Projects' })).toBeVisible();
}

/** What the rows say to a screen reader, top to bottom: each project with its level and number, and the lines. */
function rows(): Promise<(string | null)[]> {
  return page
    .getByRole('grid', { name: 'Projects by priority' })
    .getByRole('row')
    .evaluateAll((all) => all.map((row) => row.getAttribute('aria-label')));
}

/** The name of the element with focus. While a row is lifted, that is the place it would take. */
function focused(): Promise<string | null> {
  return page.evaluate(() => document.activeElement?.getAttribute('aria-label') ?? null);
}

/** Goes to a project's handle from the first one with ↓ and lifts the project with Enter. */
async function lift(project: { name: string }): Promise<void> {
  const list = page.getByRole('grid', { name: 'Projects by priority' });
  await list
    .getByRole('button', { name: /^Move / })
    .first()
    .focus();
  for (let i = 0; i < projects.length + 1 && (await focused()) !== `Move ${project.name}`; i += 1) {
    await page.keyboard.press('ArrowDown');
  }
  expect(await focused()).toBe(`Move ${project.name}`);
  await page.keyboard.press('Enter');
  // React Aria listens for the arrows once focus is on the first place to drop.
  await expect.poll(focused).toMatch(/^Insert /);
}

/** Drops the lifted project with Enter and waits until the server has saved the ranking. */
async function drop(): Promise<void> {
  const saved = page.waitForResponse((response) => response.url().includes('/projects/setRanking'));
  await page.keyboard.press('Enter');
  expect((await saved).status()).toBe(200);
}

/** The task keys of Assigned to you on the owner's Home, top to bottom. */
async function assignedKeys(): Promise<(string | null)[]> {
  await page.goto(w('/', workspace.slug));
  await settle(page);
  // With nothing but assigned tasks, Home says "All clear" until this button shows them.
  await page.getByRole('button', { name: 'See assigned tasks' }).click();
  const group = await openHomeGroup(page, 'Assigned to you');
  return group
    .locator('a[data-task-key]')
    .evaluateAll((links) => links.map((link) => link.getAttribute('data-task-key')));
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
  // The admin ends in the first workspace, so "/" lands there for the specs that run after this one.
  if (page && !page.isClosed()) await page.goto(w()).catch(() => {});
  await context?.close();
});

test('a new workspace starts with every project Normal and unranked', async () => {
  await signInAsAdmin(page);
  await page.goto(w());
  await settle(page);
  await page.getByRole('button', { name: /: workspace menu$/ }).click();
  await page.getByRole('menuitem', { name: 'New workspace' }).click();
  const dialog = page.getByRole('dialog', { name: 'New workspace' });
  await dialog.getByLabel('Name').fill(workspace.name);
  await expect(dialog.getByRole('textbox', { name: 'Address' })).toHaveValue(workspace.slug);
  await dialog.getByRole('button', { name: /Create workspace/ }).click();
  await expect(page).toHaveURL(workspaceHomeURL(workspace.slug), { timeout: 15_000 });

  const options = { workspace: workspace.slug };
  const me = await api<{ user: { id: string } }>(page.request, 'GET', '/me', undefined, options);
  for (const project of projects) await api(page.request, 'POST', '/projects', project, options);
  for (const { key, ...task } of tasks) {
    const body = { ...task, status: 'todo', assignee: me.user.id };
    expect((await api<{ key: string }>(page.request, 'POST', '/tasks', body, options)).key).toBe(key);
  }

  await openProjects();
  expect(await rows()).toEqual([
    'Normal starts here',
    'Atlas, Normal, not ranked, 1 open',
    'Beacon, Normal, not ranked, 2 open',
    'Comet, Normal, not ranked, 1 open',
    'Low starts here',
  ]);
  await expect(page.getByText(/^No project is High yet\./)).toBeVisible();
  // Only the tasks' own priority counts, then the newest update.
  expect(await assignedKeys()).toEqual(['CMT-1', 'BCN-1', 'ATL-1', 'BCN-2']);
});

test('the owner moves a project across the Normal line with the keyboard, and it stays High', async () => {
  await openProjects();
  await lift(atlas);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText('Moving Atlas to High')).toBeVisible();
  await drop();
  await expect(page.getByText(/^Moving /)).toHaveCount(0);

  await page.reload();
  await settle(page);
  expect(await rows()).toEqual([
    'Atlas, High, number 1, 1 open',
    'Normal starts here',
    'Beacon, Normal, not ranked, 2 open',
    'Comet, Normal, not ranked, 1 open',
    'Low starts here',
  ]);
  expect(await places()).toEqual([
    ['ATL', 'high', 0],
    ['BCN', 'normal', null],
    ['CMT', 'normal', null],
  ]);
  expect(await assignedKeys()).toEqual(['ATL-1', 'CMT-1', 'BCN-1', 'BCN-2']);
});

test('Home follows the position of two High projects, and the preview shows a swap before the drop', async () => {
  await openProjects();
  await lift(beacon);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText('Moving Beacon below Atlas')).toBeVisible();
  await drop();
  expect(await places()).toEqual([
    ['ATL', 'high', 0],
    ['BCN', 'high', 1],
    ['CMT', 'normal', null],
  ]);
  expect(await assignedKeys()).toEqual(['ATL-1', 'BCN-1', 'BCN-2', 'CMT-1']);

  await openProjects();
  await lift(beacon);
  await page.keyboard.press('ArrowUp');
  await expect(page.getByText('Moving Beacon above Atlas')).toBeVisible();
  await expect(page.getByText('With Beacon above Atlas, BCN-1 moves above ATL-1.')).toBeVisible();
  await drop();
  expect(await places()).toEqual([
    ['BCN', 'high', 0],
    ['ATL', 'high', 1],
    ['CMT', 'normal', null],
  ]);
  // The Medium tasks swap. Beacon's Low task stays below Atlas' Medium one.
  const swapped = ['BCN-1', 'ATL-1', 'BCN-2', 'CMT-1'];
  expect(await assignedKeys()).toEqual(swapped);
  const list = await api<{ items: { key: string }[] }>(page.request, 'GET', '/tasks', undefined, {
    workspace: workspace.slug,
  });
  expect(list.items.map((task) => task.key)).toEqual(swapped);
});

test('a member reads the same list without handles, and the API refuses their ranking', async ({
  browser,
}) => {
  const memberPage = await joinAsMember(browser, page, ida, { slug: workspace.slug });
  memberContext = memberPage.context();
  collectPageErrors(memberPage, pageErrors);

  await openProjects(memberPage);
  await expect(memberPage.getByText('Owners and admins set this order.')).toBeVisible();
  const items = memberPage.getByRole('list', { name: 'Projects by priority' }).getByRole('listitem');
  await expect(items).toHaveText([/Beacon/, /Atlas/, /Normal\s*starts here/, /Comet/, /Low\s*starts here/]);
  await expect(memberPage.getByRole('button', { name: /^Move / })).toHaveCount(0);
  await expect(memberPage.getByRole('grid')).toHaveCount(0);
  await expect(memberPage.getByText(/^No open task is assigned to you/)).toBeVisible();

  const before = await places();
  const refused = await memberPage.request.fetch(`${baseURL}/api/v1/projects/ranking`, {
    method: 'PUT',
    headers: { 'x-zamu-workspace': workspace.slug },
    data: { high: [comet.key], normal: [], low: [] },
  });
  expect(refused.status()).toBe(403);
  expect(((await refused.json()) as { detail: string }).detail).toBe(refusal);
  expect(await places()).toEqual(before);
});

test('deletes its workspace, so the other specs find the server as it was', async () => {
  await page.goto(w('/settings/general', workspace.slug));
  await settle(page);
  await page.getByRole('button', { name: 'Delete workspace' }).click();
  const remove = page.getByRole('alertdialog', { name: `Delete ${workspace.name}?` });
  await remove.getByRole('textbox', { name: `Type ${workspace.slug} to confirm` }).fill(workspace.slug);
  await remove.getByRole('button', { name: 'Delete workspace' }).click();
  await expect(page).toHaveURL(workspaceHomeURL(), { timeout: 15_000 });
});

test('no page errors during the flow', () => {
  expect(pageErrors).toEqual([]);
});
