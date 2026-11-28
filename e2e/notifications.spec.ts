// The Inbox end to end (0.13.0). Ana mentions Lena, a second person, in a comment from the web app: Lena's
// sidebar shows the Inbox count, G then I opens the Inbox, and the row lands on the comment (?n= and
// &comment=, the comment marked "You were mentioned", "Back to Inbox"); the count drops and Esc goes back.
// An agent key moves a task to In review and Ana gets "finished and moved it to In review", with no second
// "needs your review" row. The daily notifications.dates job, run with a fixed clock (jobs.ts), notifies a
// check-again day once however often it runs. `zamu inbox --json` as the agent lists Ana's mention of it,
// and `zamu inbox read` marks it. Ana marks all read with Shift+U and Undo puts back exactly those. Lena
// switches Mentions off in Settings › You › Notifications: a new mention writes nothing, switching it back
// on brings nothing back, and the next mention arrives.
//
// The tests build on each other, so they share pages and run in order. The job's clock is a fixed day long
// past, so no other spec's tasks fall on it and nothing compares with the real date.
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { createCli, parseJson } from './cli';
import { runJob, sql } from './jobs';
import { addAgent, admin, api, collectPageErrors, settle, signInAsAdmin, w, workspaceSlug } from './session';
import { baseURL } from './stack';

const project = { name: 'Notices', key: 'NTC' };
/** NTC-1 to NTC-5. */
const tasks = {
  mention: { key: 'NTC-1', title: 'Reconcile the March payout totals' },
  review: { key: 'NTC-2', title: 'Retry declined card top-ups' },
  checkAgain: { key: 'NTC-3', title: 'Renew the acquirer certificate' },
  agentMention: { key: 'NTC-4', title: 'Split the fee report by region' },
  muted: { key: 'NTC-5', title: 'Archive the old settlement files' },
} as const;
const agentName = 'notice-agent';
/** The second person, invited to the workspace. */
const lena = { name: 'Lena Park', email: 'lena@example.com', password: 'lena-password-1234' };
/** The day the date job runs on: 07:00 UTC (compose sets no APP_TIME_ZONE) on a day long past. */
const jobDay = '2025-03-14';
const jobNow = `${jobDay}T07:00:00.000Z`;
const checkAgainReason = 'The acquirer sends the new certificate this week';

/** The parts of a notification (GET /api/v1/inbox, zamu.v1.inbox) the spec reads. */
interface NotificationShape {
  id: string;
  kind: string;
  readAt: string | null;
  task: { key: string };
  actor: { name: string } | null;
  onBehalfOf: { name: string } | null;
  statusTo: string | null;
  onDate: string | null;
  excerpt: string | null;
  commentId: string | null;
  checkAgainReason: string | null;
}
interface InboxPage {
  items: NotificationShape[];
  nextCursor: string | null;
  unread: number;
}
interface MarkResult {
  marked: number;
  ids: string[];
}
interface CommentShape {
  id: string;
  body: string;
}

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let lenaContext: BrowserContext;
let lenaPage: Page;
const pageErrors: string[] = [];
const cli = createCli();

/** The sidebar's Inbox item; its accessible name carries the unread count. */
function inboxItem(target: Page) {
  return target.getByRole('navigation', { name: 'Main' }).locator('[data-sidebar-item="inbox"]');
}

/** The unread count after Inbox in the sidebar: data-count on the badge, absent at 0. */
async function sidebarCount(target: Page): Promise<number> {
  const badge = inboxItem(target).locator('[data-count]');
  if ((await badge.count()) === 0) return 0;
  return Number(await badge.getAttribute('data-count'));
}

async function inboxCount(target: Page): Promise<number> {
  return (await api<{ unread: number }>(target.request, 'GET', '/inbox/count')).unread;
}

async function inbox(target: Page, tab: 'unread' | 'all' = 'all'): Promise<InboxPage> {
  return api<InboxPage>(target.request, 'GET', `/inbox?tab=${tab}&limit=100`);
}

/** The caller's notifications about one task, newest first. */
async function notificationsOn(target: Page, key: string): Promise<NotificationShape[]> {
  return (await inbox(target)).items.filter((item) => item.task.key === key);
}

/** An Inbox row of `kind` about the task `key`; it carries data-unread while unread. */
function row(target: Page, kind: string, key: string) {
  return target.locator(`[data-notification="${kind}"]`).filter({ hasText: key });
}

/** The row's link to the task view: the element J and K focus, named by the row's sentence. */
function rowLink(target: Page, kind: string, key: string) {
  return row(target, kind, key).locator('a[href*="?n="]');
}

function toast(target: Page, text: string | RegExp) {
  return target.getByRole('status').filter({ hasText: text });
}

/** Notifications stored for a comment, read from the database. */
function notificationsForComment(commentId: string): number {
  return Number(sql(`select count(*) from notification where comment_id = '${commentId}'`)[0] ?? 0);
}

/** Ana comments on a task through the API; @email and @agent-name become mentions. */
async function comment(key: string, body: string): Promise<CommentShape> {
  return api<CommentShape>(page.request, 'POST', `/tasks/${key}/comments`, { body });
}

/** zamu as the agent; the JSON result of a command that worked. */
function zamu<T>(args: string[], schema: string): T {
  const result = cli.run([...args, '--json']);
  expect(result.code, result.stdout + result.stderr).toBe(0);
  return parseJson<T>(result, schema);
}

/** Creates an invitation in Settings > Members and returns its link. */
async function invite(email: string): Promise<string> {
  await page.goto(w('/settings/members'));
  await settle(page);
  await page.getByRole('button', { name: 'Invite person' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite person' });
  await dialog.getByLabel('Email').fill(email);
  await dialog.getByRole('button', { name: 'Create invitation link' }).click();
  const shown = page.getByRole('dialog', { name: 'Invitation link' });
  const link = shown.locator('code, pre').filter({ hasText: '/invite/' }).first();
  await expect(link).toBeVisible();
  const href = (await link.textContent())?.trim() ?? '';
  expect(href).toMatch(/\/invite\/[0-9a-f-]+$/);
  await shown.getByRole('button', { name: 'Done' }).click();
  await expect(shown).toBeHidden();
  return href;
}

/** Accepts the invitation in a context of its own: Lena's page, signed in on the workspace's Home. */
async function join(browser: Browser, link: string): Promise<void> {
  lenaContext = await browser.newContext({ baseURL });
  lenaPage = await lenaContext.newPage();
  collectPageErrors(lenaPage, pageErrors);
  await lenaPage.goto(link);
  await settle(lenaPage);
  await lenaPage.getByLabel('Your name').fill(lena.name);
  await lenaPage.getByLabel('Password').fill(lena.password);
  await lenaPage.getByRole('button', { name: 'Join workspace' }).click();
  await expect(lenaPage).toHaveURL(new RegExp(`/w/${workspaceSlug}/?(?:\\?.*)?$`), { timeout: 15_000 });
}

/** Takes the focus off any field, so single-key shortcuts reach the page. */
async function blur(target: Page): Promise<void> {
  await target.evaluate(() => (document.activeElement as HTMLElement | null)?.blur?.());
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  page = await context.newPage();
  collectPageErrors(page, pageErrors);
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object pattern as the first argument.
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus) return;
  if (page)
    await testInfo.attach('page at failure', { body: await page.screenshot(), contentType: 'image/png' });
  if (lenaPage) {
    await testInfo.attach('second person at failure', {
      body: await lenaPage.screenshot(),
      contentType: 'image/png',
    });
  }
});

test.afterAll(async () => {
  await lenaContext?.close();
  await context?.close();
  cli.dispose();
});

test('set up: a project, an agent with a key, and a second person invited', async ({ browser }) => {
  await signInAsAdmin(page);
  await api(page.request, 'POST', '/projects', project);
  for (const task of Object.values(tasks)) {
    await api(page.request, 'POST', '/tasks', { project: project.key, title: task.title });
  }
  const key = await addAgent(page, agentName, [project.key]);
  const login = cli.run(['login', '--key', key, '--url', baseURL, '--json']);
  expect(login.code, login.stdout + login.stderr).toBe(0);

  await join(browser, await invite(lena.email));
  // A new member starts with an empty Inbox and every kind switched on.
  expect(await inboxCount(lenaPage)).toBe(0);
  const me = await api<{ notifications: Record<string, boolean> }>(lenaPage.request, 'GET', '/me');
  expect(me.notifications).toEqual({
    mention: true,
    assigned: true,
    review: true,
    agentFinished: true,
    dates: true,
  });
});

test('a mention from the web reaches the other person: the count, G then I, landing on the comment', async () => {
  // Ana mentions Lena from the comment box: M opens it, @ the picker, Enter inserts, Ctrl+Enter sends.
  await page.goto(w(`/p/${project.key}/${tasks.mention.key}`));
  await settle(page);
  await blur(page);
  await page.keyboard.press('m');
  const composer = page.getByRole('textbox', { name: 'Comment' });
  await expect(composer).toBeFocused();
  await page.keyboard.type('Can you check the March totals @Len');
  const picker = page.getByRole('listbox', { name: 'Mention' });
  await expect(picker.getByRole('option', { name: new RegExp(lena.name) })).toBeVisible();
  await page.keyboard.press('Enter');
  await expect(picker).toBeHidden();
  await page.keyboard.type('before Friday');
  await page.keyboard.press('Control+Enter');
  await expect(composer).toBeHidden();
  const history = page.getByRole('region', { name: 'Activity' });
  await expect(history.getByRole('article', { name: `Comment by ${admin.name}` })).toContainText(lena.name);

  // One notification, for Lena only: Ana is never notified about her own comment.
  const [notification] = await notificationsOn(lenaPage, tasks.mention.key);
  expect(notification).toMatchObject({
    kind: 'mention',
    readAt: null,
    actor: { name: admin.name },
  });
  expect(notification?.excerpt).toContain('Can you check the March totals');
  const commentId = notification?.commentId ?? '';
  expect(commentId).not.toBe('');
  expect(notificationsForComment(commentId)).toBe(1);

  // Lena's sidebar counts it.
  await lenaPage.goto(w());
  await settle(lenaPage);
  await expect(inboxItem(lenaPage)).toHaveAccessibleName('Inbox, 1 unread');
  expect(await sidebarCount(lenaPage)).toBe(1);

  // G then I opens the Inbox, where the row is unread.
  await blur(lenaPage);
  await lenaPage.keyboard.press('g');
  await lenaPage.keyboard.press('i');
  await expect(lenaPage).toHaveURL(new RegExp(`/w/${workspaceSlug}/inbox$`), { timeout: 10_000 });
  await settle(lenaPage);
  await expect(lenaPage.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
  await expect(inboxItem(lenaPage)).toHaveAttribute('aria-current', 'page');
  const mentionRow = row(lenaPage, 'mention', tasks.mention.key);
  await expect(mentionRow).toHaveAttribute('data-unread', 'true');
  await expect(rowLink(lenaPage, 'mention', tasks.mention.key)).toHaveAccessibleName(
    new RegExp(`^Unread\\. ${admin.name} mentioned you in a comment on ${tasks.mention.key} `),
  );
  await expect(mentionRow).toContainText('Can you check the March totals');

  // J focuses the row, Enter opens the task on the comment.
  await blur(lenaPage);
  await lenaPage.keyboard.press('j');
  await expect(rowLink(lenaPage, 'mention', tasks.mention.key)).toBeFocused();
  await lenaPage.keyboard.press('Enter');
  await expect(lenaPage).toHaveURL(
    new RegExp(`/p/${project.key}/${tasks.mention.key}\\?n=${notification?.id}&comment=${commentId}$`),
    { timeout: 10_000 },
  );
  const landed = lenaPage
    .getByRole('region', { name: 'Activity' })
    .getByRole('article', { name: `Comment by ${admin.name}` });
  await expect(landed).toHaveAttribute('data-landed', 'hit');
  await expect(landed).toContainText('You were mentioned');
  await expect(lenaPage.getByRole('link', { name: 'Back to Inbox' })).toBeVisible();
  // The ring goes after 3 seconds; the pill stays.
  await expect(landed).toHaveAttribute('data-landed', '', { timeout: 6_000 });
  await expect(landed).toContainText('You were mentioned');

  // Opening it marked it read: the count drops.
  await expect.poll(() => inboxCount(lenaPage)).toBe(0);
  await expect(inboxItem(lenaPage)).toHaveAccessibleName('Inbox');
  expect((await notificationsOn(lenaPage, tasks.mention.key))[0]?.readAt).not.toBeNull();

  // Esc goes back to the Inbox, which has nothing new; All still lists it, read.
  await settle(lenaPage);
  await blur(lenaPage);
  await lenaPage.keyboard.press('Escape');
  await expect(lenaPage).toHaveURL(new RegExp(`/w/${workspaceSlug}/inbox$`), { timeout: 10_000 });
  await expect(lenaPage.getByText('Nothing new')).toBeVisible();
  await blur(lenaPage);
  await lenaPage.keyboard.press('v');
  await expect(lenaPage).toHaveURL(/\/inbox\?tab=all$/);
  await expect(row(lenaPage, 'mention', tasks.mention.key)).toBeVisible();
  await expect(row(lenaPage, 'mention', tasks.mention.key)).not.toHaveAttribute('data-unread', /.*/);
});

test('an agent moves a task to In review: its person gets "finished and moved it to In review"', async () => {
  const update = zamu<{ key: string; status: string }>(
    ['tasks', 'update', tasks.review.key, '--status', 'in_review'],
    'zamu.v1.tasks.update',
  );
  expect(update).toMatchObject({ key: tasks.review.key, status: 'in_review' });

  // One row, agent finished, and not a second "needs your review" for the same move.
  const rows = await notificationsOn(page, tasks.review.key);
  expect(rows.map((item) => item.kind)).toEqual(['agent_finished']);
  expect(rows[0]).toMatchObject({
    readAt: null,
    statusTo: 'in_review',
    actor: { name: agentName },
    onBehalfOf: { name: admin.name },
  });
  // The agent itself gets nothing for its own move.
  expect(zamu<InboxPage>(['inbox', '--all'], 'zamu.v1.inbox').items).toEqual([]);

  await page.goto(w('/inbox'));
  await settle(page);
  const finished = row(page, 'agent_finished', tasks.review.key);
  await expect(finished).toContainText('finished and moved it to In review');
  await expect(finished).toContainText(agentName);
  await expect(finished).toContainText('for you');
  await expect(finished).toContainText(tasks.review.title);
  await expect(finished).toHaveAttribute('data-unread', 'true');
});

test('the date job with a fixed clock notifies a check-again day once, however often it runs', async () => {
  await api(page.request, 'PATCH', `/tasks/${tasks.checkAgain.key}`, {
    checkAgain: { on: jobDay, reason: checkAgainReason },
  });

  const first = runJob<{ checkAgain: number; due: number }>('notifications.dates', { now: jobNow });
  expect(first).toEqual({ state: 'completed', output: { checkAgain: 1, due: 0 } });
  // Run again for the same day: the unique index keeps it at one.
  const second = runJob<{ checkAgain: number; due: number }>('notifications.dates', { now: jobNow });
  expect(second).toEqual({ state: 'completed', output: { checkAgain: 0, due: 0 } });

  // Ana created the task and nobody holds it: the notification is hers, with no actor and the reason.
  const rows = await notificationsOn(page, tasks.checkAgain.key);
  expect(rows).toHaveLength(1);
  expect(rows[0]).toMatchObject({
    kind: 'check_again',
    actor: null,
    onDate: jobDay,
    checkAgainReason,
    readAt: null,
  });
  expect(await notificationsOn(lenaPage, tasks.checkAgain.key)).toEqual([]);

  await page.reload();
  await settle(page);
  const checkRow = row(page, 'check_again', tasks.checkAgain.key);
  await expect(checkRow).toHaveCount(1);
  await expect(checkRow).toContainText('Check again today');
  await expect(checkRow).toContainText(checkAgainReason);
  // Its time is the job's clock, so it sits under Earlier.
  await expect(page.locator('section[aria-label="Earlier"]').locator(checkRow)).toHaveCount(1);
});

test('zamu inbox --json as the agent lists a mention of it; zamu inbox read marks it', async () => {
  const mention = await comment(tasks.agentMention.key, `@${agentName} can you split this by region?`);
  expect(mention.body).toMatch(new RegExp(`^\\[@${agentName}\\]\\(mention:[^)]+\\) can you split`));

  const unread = zamu<InboxPage>(['inbox'], 'zamu.v1.inbox');
  expect(unread.unread).toBe(1);
  expect(unread.items).toHaveLength(1);
  const [item] = unread.items;
  expect(item).toMatchObject({
    kind: 'mention',
    readAt: null,
    task: { key: tasks.agentMention.key },
    actor: { name: admin.name },
    commentId: mention.id,
  });
  expect(item?.excerpt).toContain('can you split this by region?');

  const text = cli.run(['inbox']);
  expect(text.code, text.stdout + text.stderr).toBe(0);
  expect(text.stdout).toMatch(
    new RegExp(`^${tasks.agentMention.key}\\s+mentioned you\\s+${admin.name}`, 'm'),
  );
  expect(text.stdout).toContain(item?.id ?? 'missing id');

  const read = zamu<MarkResult>(['inbox', 'read', item?.id ?? ''], 'zamu.v1.inbox.read');
  expect(read).toEqual({ marked: 1, ids: [item?.id] });
  expect(zamu<InboxPage>(['inbox'], 'zamu.v1.inbox')).toMatchObject({ items: [], unread: 0 });
  // Marking it again changes nothing.
  expect(zamu<MarkResult>(['inbox', 'read', item?.id ?? ''], 'zamu.v1.inbox.read').marked).toBe(0);
});

test('Shift+U marks all read, and Undo marks exactly those unread again', async () => {
  await page.goto(w('/inbox'));
  await settle(page);
  const before = await inboxCount(page);
  // At least the agent's finish and the check-again day from above.
  expect(before).toBeGreaterThanOrEqual(2);
  const unreadBefore = (await inbox(page, 'unread')).items.map((item) => item.id).sort();
  await expect.poll(() => sidebarCount(page)).toBe(before);

  await blur(page);
  await page.keyboard.press('Shift+U');
  const marked = toast(page, `Marked ${before} as read`);
  await expect(marked).toBeVisible();
  await expect(inboxItem(page)).toHaveAccessibleName('Inbox');
  await expect(page.getByText('Nothing new')).toBeVisible();
  expect(await inboxCount(page)).toBe(0);

  // ⌘Z on macOS, Ctrl+Z elsewhere, while the toast shows.
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => inboxCount(page)).toBe(before);
  expect((await inbox(page, 'unread')).items.map((item) => item.id).sort()).toEqual(unreadBefore);
  await expect.poll(() => sidebarCount(page)).toBe(before);
  await expect(inboxItem(page)).toHaveAccessibleName(`Inbox, ${before} unread`);
});

test('Settings › You › Notifications: with Mentions off a new mention writes nothing', async () => {
  await lenaPage.goto(w('/settings/notifications'));
  await settle(lenaPage);
  await expect(lenaPage.getByRole('heading', { name: 'Notifications' })).toBeVisible();
  const mentions = lenaPage.getByRole('switch', { name: 'Mentions' });
  await expect(mentions).toBeChecked();
  await mentions.click({ force: true });
  await expect(mentions).not.toBeChecked();
  await expect
    .poll(
      async () =>
        (await api<{ notifications: { mention: boolean } }>(lenaPage.request, 'GET', '/me')).notifications
          .mention,
    )
    .toBe(false);
  // It holds after a reload: it was saved, not only flipped.
  await lenaPage.reload();
  await settle(lenaPage);
  await expect(lenaPage.getByRole('switch', { name: 'Mentions' })).not.toBeChecked();
  await expect(lenaPage.getByRole('switch', { name: 'Assigned to you' })).toBeChecked();

  const muted = await comment(tasks.muted.key, `@${lena.email} the old files can go after the audit.`);
  expect(muted.body).toContain(`[@${lena.name}](mention:`);
  expect(notificationsForComment(muted.id)).toBe(0);
  expect(await inboxCount(lenaPage)).toBe(0);
  expect(await notificationsOn(lenaPage, tasks.muted.key)).toEqual([]);

  // Back on: the mention from while it was off stays away, and the next one arrives.
  await lenaPage.getByRole('switch', { name: 'Mentions' }).click({ force: true });
  await expect(lenaPage.getByRole('switch', { name: 'Mentions' })).toBeChecked();
  await expect
    .poll(
      async () =>
        (await api<{ notifications: { mention: boolean } }>(lenaPage.request, 'GET', '/me')).notifications
          .mention,
    )
    .toBe(true);
  expect(notificationsForComment(muted.id)).toBe(0);
  const next = await comment(tasks.muted.key, `@${lena.email} and the 2023 ones too.`);
  expect(notificationsForComment(next.id)).toBe(1);
  expect(await inboxCount(lenaPage)).toBe(1);
  expect((await notificationsOn(lenaPage, tasks.muted.key)).map((item) => item.commentId)).toEqual([next.id]);
});

test('no page errors during the flow', () => {
  expect(pageErrors).toEqual([]);
});
