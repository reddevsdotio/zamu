// "Open task links in the desktop app" (Settings > You > Notifications): which page loads hand their task to
// Zamu for desktop. Headless Chromium has no app to open and no prompt to answer, so the spec catches the
// click on the zamu:// link in the page. What a real Chrome or Firefox does with the link is in docs/desktop.md.
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { admin, api, settle, signInAsAdmin, w } from './session';
import { baseURL } from './stack';

const project = { name: 'Task links', key: 'LNK' };
const COMMENT = '70000000-0000-4000-8000-000000000002';
const app = (path: string) => `zamu://${new URL(baseURL).host}${path}`;
const task = (n: number) => w(`/p/${project.key}/${project.key}-${n}`);

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
const opened: string[] = [];

/** Opens an address the way a link in chat does: in a new tab, with no referrer. */
async function fromOutside(path: string): Promise<Page> {
  const tab = await context.newPage();
  await tab.goto(path);
  await settle(tab);
  return tab;
}

/** The links handed over since the last call. */
const handed = () => opened.splice(0);

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext();
  await context.exposeFunction('zamuOpened', (link: string) => opened.push(link));
  await context.addInitScript(() => {
    const click = HTMLAnchorElement.prototype.click;
    HTMLAnchorElement.prototype.click = function (this: HTMLAnchorElement) {
      if (this.protocol !== 'zamu:') return click.call(this);
      (window as unknown as { zamuOpened: (link: string) => void }).zamuOpened(this.href);
    };
  });
  page = await context.newPage();
  await signInAsAdmin(page);
  await api(page.request, 'POST', '/projects', project);
  for (const title of ['Send the receipt again', 'Round the exchange rate']) {
    await api(page.request, 'POST', '/tasks', { project: project.key, title });
  }
});

test.afterAll(async () => {
  await context?.close();
});

test('stays in the browser until the switch is on', async () => {
  await (await fromOutside(task(1))).close();
  expect(handed()).toEqual([]);

  await page.goto(w('/settings/notifications'));
  await settle(page);
  const row = page.getByRole('switch', { name: 'Open task links in the desktop app' });
  await expect(row).not.toBeChecked();
  await page.getByText('Open task links in the desktop app').click();
  await expect(row).toBeChecked();
  await page.reload();
  await expect(row).toBeChecked();
});

test('hands over a task opened from outside, once, with its query', async () => {
  const tab = await fromOutside(`${task(1)}?comment=${COMMENT}`);
  expect(handed()).toEqual([app(`${task(1)}?comment=${COMMENT}`)]);
  // Nothing took the window's focus, as when Chrome drops the link.
  await expect(tab.getByText('Nothing opened? Your browser may need a click first.')).toBeVisible();
  await tab.getByRole('button', { name: 'Open in desktop app' }).click();
  expect(handed()).toEqual([app(`${task(1)}?comment=${COMMENT}`)]);

  await tab.reload();
  await settle(tab);
  expect(handed()).toEqual([]);
  await tab.close();
});

test('leaves tasks opened inside Zamu in the browser', async () => {
  await page.goto(w(`/p/${project.key}`));
  await settle(page);
  await page.goto(task(1), { referer: new URL(w(`/p/${project.key}`), baseURL).href });
  await settle(page);
  expect(handed()).toEqual([]);

  // A link in a comment opens a new tab. Its referrer is this server.
  await api(page.request, 'POST', `/tasks/${project.key}-1/comments`, {
    body: `Same cause as ${new URL(task(2), baseURL).href}`,
  });
  await page.reload();
  const [tab] = await Promise.all([
    context.waitForEvent('page'),
    page.getByRole('link', { name: task(2) }).click(),
  ]);
  await settle(tab);
  await expect(tab).toHaveURL(new RegExp(`${task(2)}$`));
  expect(handed()).toEqual([]);
  await tab.close();
});

test('keeps an address that asks for the browser, and cleans it', async () => {
  const tab = await fromOutside(`${task(1)}?open=browser`);
  await expect(tab).toHaveURL(new RegExp(`${task(1)}$`));
  expect(handed()).toEqual([]);
  await tab.close();
});

test('hands over from the sign-in page, and not again after signing in', async () => {
  await context.clearCookies();
  const tab = await fromOutside(task(2));
  await expect(tab).toHaveURL(/\/signin\?redirect=/);
  expect(handed()).toEqual([app(task(2))]);
  await tab.getByLabel('Email').fill(admin.email);
  await tab.getByLabel('Password').fill(admin.password);
  await tab.getByRole('button', { name: 'Sign in' }).click();
  await expect(tab).toHaveURL(new RegExp(`${task(2)}$`));
  await settle(tab);
  expect(handed()).toEqual([]);
});
