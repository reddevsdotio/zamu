// A visit to zamu.dev stores nothing in the browser, and each page view and counted click leaves it once. The
// privacy policy promises both (docs/privacy.md, "The website zamu.dev").
//
// The spec reads the built site from apps/site/dist and answers https://zamu.dev with those files, so the pages run
// on the one host where the analytics script sends. Requests to PostHog are answered here and kept. Every other
// host is refused, so a run reaches nothing outside this machine.
import { existsSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { type BrowserContext, expect, type Page, test } from '@playwright/test';
import { ANALYTICS } from '../../apps/site/src/lib/analytics';
import { THEME_KEY } from '../../apps/site/src/lib/theme';

const SITE = 'https://zamu.dev';
const dist = join(import.meta.dirname, '..', '..', 'apps', 'site', 'dist');

interface SentEvent {
  event: string;
  distinct_id: string;
  properties: Record<string, unknown>;
}

interface Visit {
  /** What reached PostHog's address, in order. */
  events: SentEvent[];
  /** Hosts other than zamu.dev and PostHog that a page asked for. */
  otherHosts: string[];
}

function fileFor(pathname: string): string | null {
  const file = join(dist, decodeURIComponent(pathname), pathname.endsWith('/') ? 'index.html' : '');
  return existsSync(file) && statSync(file).isFile() ? file : null;
}

/** Serves the built site as zamu.dev and keeps what the pages send. */
async function serveSite(context: BrowserContext): Promise<Visit> {
  const visit: Visit = { events: [], otherHosts: [] };
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.href === ANALYTICS.endpoint) {
      visit.events.push(route.request().postDataJSON() as SentEvent);
      await route.fulfill({ json: { status: 'Ok' } });
    } else if (url.origin === SITE) {
      const file = fileFor(url.pathname);
      // GitHub Pages answers an address without a file with 404.html.
      await route.fulfill(file ? { path: file } : { status: 404, path: join(dist, '404.html') });
    } else {
      // A link that leaves the site, such as GitHub. The click is what the spec is after, not the page behind it.
      visit.otherHosts.push(url.host);
      await route.fulfill({ contentType: 'text/html', body: '<title>Elsewhere</title>' });
    }
  });
  return visit;
}

/** Everything a page can leave behind for its next visit. */
async function stored(page: Page) {
  return {
    cookies: await page.context().cookies(),
    ...(await page.evaluate(async () => ({
      documentCookie: document.cookie,
      localStorage: Object.fromEntries(Object.entries(localStorage)),
      sessionStorage: Object.fromEntries(Object.entries(sessionStorage)),
      databases: (await indexedDB.databases()).map((database) => database.name),
      caches: await caches.keys(),
    }))),
  };
}

const nothing = {
  cookies: [],
  documentCookie: '',
  localStorage: {},
  sessionStorage: {},
  databases: [],
  caches: [],
};

const pageViews = (visit: Visit) =>
  visit.events.filter(({ event }) => event === '$pageview').map(({ properties }) => properties.$pathname);

test.beforeAll(() => {
  expect(existsSync(join(dist, 'index.html')), 'run `pnpm --filter site build` first').toBe(true);
});

let visit: Visit;

test.beforeEach(async ({ context, page }) => {
  visit = await serveSite(context);
  await page.goto(SITE);
  // The flag in visit.config.ts. With `true` here the analytics script sends nothing and every test below fails.
  expect(await page.evaluate(() => navigator.webdriver)).toBe(false);
});

test('the landing page stores nothing and sends one page view', async ({ page }) => {
  await page.getByRole('heading', { name: 'Get it' }).scrollIntoViewIfNeeded();
  await expect(page.getByRole('heading', { name: 'Get it' })).toBeInViewport();

  expect(await stored(page)).toEqual(nothing);
  expect(visit.events).toEqual([
    {
      api_key: ANALYTICS.key,
      event: '$pageview',
      distinct_id: '$posthog_cookieless',
      properties: {
        $cookieless_mode: true,
        $process_person_profile: false,
        $host: 'zamu.dev',
        $raw_user_agent: await page.evaluate(() => navigator.userAgent),
        $current_url: 'https://zamu.dev/',
        $pathname: '/',
        $referring_domain: '$direct',
      },
    },
  ]);
  expect(visit.otherHosts).toEqual([]);
});

test('reading the docs stores nothing, through a search and a change of page', async ({ page }) => {
  await page.getByRole('navigation', { name: 'Site' }).getByRole('link', { name: 'Docs' }).click();
  await expect(page).toHaveURL(`${SITE}/docs/guide/`);

  // The search loads the Pagefind index, which is the only code on the site that Zamu did not write.
  await page.keyboard.press('/');
  const search = page.getByRole('dialog', { name: 'Search the docs' });
  await search.getByRole('combobox').fill('waves');
  await expect(search.getByRole('option').first()).toBeVisible();
  await page.keyboard.press('Escape');

  // Starlight's own sidebar script would write the open groups to sessionStorage when the page is left.
  await page.locator('.d-side').getByRole('link', { name: 'Self-hosting' }).click();
  await expect(page).toHaveURL(`${SITE}/docs/self-hosting/`);
  await page.goto(`${SITE}/privacy/`);

  expect(await stored(page)).toEqual(nothing);
  expect(pageViews(visit)).toEqual(['/', '/docs/guide/', '/docs/self-hosting/', '/privacy/']);
  // A page reached from another page of the site names the site, and one opened by its address names nobody.
  expect(visit.events.map(({ properties }) => properties.$referring_domain)).toEqual([
    '$direct',
    'zamu.dev',
    'zamu.dev',
    '$direct',
  ]);
  expect(visit.otherHosts).toEqual([]);
});

test('an address without a page stores nothing and is counted under its own address', async ({ page }) => {
  await page.goto(`${SITE}/docs/no-such-page/?from=mail#top`);
  await expect(page.getByRole('heading', { name: 'This page does not exist.' })).toBeVisible();

  expect(await stored(page)).toEqual(nothing);
  expect(visit.events.at(-1)?.properties).toMatchObject({
    $current_url: 'https://zamu.dev/docs/no-such-page/',
    $pathname: '/docs/no-such-page/',
  });
});

test('the theme toggle is the only thing that writes to storage', async ({ page }) => {
  await page.getByRole('button', { name: 'Switch between light and dark' }).click();
  await page.goto(`${SITE}/docs/agents/`);
  await page.getByRole('button', { name: 'Switch between light and dark' }).click();

  const after = await stored(page);
  expect(Object.keys(after.localStorage)).toEqual([THEME_KEY]);
  expect({ ...after, localStorage: {} }).toEqual(nothing);
  // The toggle itself is not counted.
  expect(visit.events.map(({ event }) => event)).toEqual(['$pageview', '$pageview']);
});

test('Copy on the quick start sends one event', async ({ context, page }) => {
  await context.grantPermissions(['clipboard-write']);
  await page.getByRole('button', { name: 'Copy' }).click();
  await expect(page.getByRole('button', { name: 'Copied' })).toBeVisible();

  expect(visit.events.map(({ event }) => event)).toEqual(['$pageview', 'quick_start_copied']);
  expect(visit.events[1]?.properties).toMatchObject({ $cookieless_mode: true, $pathname: '/' });
  expect(await stored(page)).toEqual(nothing);
});

const githubLinks = [
  { place: 'nav', from: '/', find: (page: Page) => page.getByRole('navigation', { name: 'Site' }) },
  { place: 'hero', from: '/', find: (page: Page) => page.locator('.c-hero') },
  { place: 'footer', from: '/', find: (page: Page) => page.getByRole('contentinfo') },
  { place: 'docs', from: '/docs/guide/', find: (page: Page) => page.locator('.d-top') },
];

for (const { place, from, find } of githubLinks) {
  test(`the GitHub link of the ${place} sends one event, and the click still leaves the page`, async ({
    page,
  }) => {
    if (from !== '/') await page.goto(SITE + from);
    const before = visit.events.length;
    await find(page)
      .getByRole('link', { name: /GitHub$/ })
      .click();
    await expect(page).toHaveTitle('Elsewhere');

    expect(visit.events.slice(before)).toEqual([
      expect.objectContaining({
        event: 'github_link_clicked',
        distinct_id: '$posthog_cookieless',
        properties: expect.objectContaining({ place, $pathname: from, $cookieless_mode: true }),
      }),
    ]);
    expect(visit.otherHosts).toEqual(['github.com']);
  });
}

// The middle button opens the link in a new tab, where the browser has one, and fires no click event.
test('a GitHub link opened with the middle button sends one event', async ({ page }) => {
  await page.getByRole('link', { name: 'View on GitHub' }).click({ button: 'middle' });

  await expect.poll(() => visit.events.length).toBe(2);
  expect(visit.events[1]).toMatchObject({ event: 'github_link_clicked', properties: { place: 'hero' } });
});

const installers = [
  { installer: 'macArm', name: 'Apple silicon, Zamu for macOS' },
  { installer: 'macIntel', name: 'Intel, Zamu for macOS' },
  { installer: 'windows', name: 'Installer, Zamu for Windows' },
  { installer: 'appImage', name: 'AppImage, Zamu for Linux' },
  { installer: 'deb', name: 'deb, Zamu for Linux' },
];

test('each desktop download sends one event that names its installer', async ({ page }) => {
  for (const { name } of installers) {
    await page.getByRole('link', { name }).click();
    await expect(page).toHaveTitle('Elsewhere');
    // Back to the page as it was: the browser restores it without running its scripts again.
    await page.goBack();
    await expect(page).toHaveURL(`${SITE}/`);
  }

  const clicks = visit.events.filter(({ event }) => event === 'desktop_download_clicked');
  expect(clicks.map(({ properties }) => properties.installer)).toEqual(
    installers.map(({ installer }) => installer),
  );
  expect(
    visit.events.filter(({ event }) => event !== 'desktop_download_clicked' && event !== '$pageview'),
  ).toEqual([]);
});
