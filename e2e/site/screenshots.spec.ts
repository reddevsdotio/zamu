// Screenshots of the web app for the landing page of zamu.dev: five screens of the seeded Northwind workspace,
// each in light and dark, at 1440 × 900 and scale 1, written as <screen>-<theme>.webp to
// apps/site/src/assets/shots (or SITE_SHOTS_DIR). server.ts starts the server and fixes its clock, and the page's
// clock stands at the same time, so a second run writes the same files.
//
// Run it with `pnpm site:screenshots`. Under any other config there is no server, and the tests are skipped.
import { mkdirSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, resolve } from 'node:path';
import { expect, type Locator, type Page, test } from '@playwright/test';
import { signInAs } from '../session';
import { repoRoot } from '../stack';
import { storeAdmin, storeWorkspace } from '../store/server';
import { SITE_CLOCK } from './server';

const SIZE = { width: 1440, height: 900 };
const THEMES = ['light', 'dark'] as const;
const baseURL = process.env.SITE_BASE_URL;
const shotsDir = resolve(repoRoot, process.env.SITE_SHOTS_DIR ?? 'apps/site/src/assets/shots');

/** A PNG as WebP, with the sharp the site has for its own images: Playwright writes PNG and JPEG only. */
async function toWebp(png: Buffer): Promise<Buffer> {
  const sharp = createRequire(join(repoRoot, 'apps', 'site', 'package.json'))('sharp') as (input: Buffer) => {
    webp(options: { quality: number; smartSubsample: boolean; effort: number }): {
      toBuffer(): Promise<Buffer>;
    };
  };
  return sharp(png).webp({ quality: 90, smartSubsample: true, effort: 6 }).toBuffer();
}

/** Scrolls the column `target` is in until it sits just below the page's header. */
async function scrollToTop(target: Locator): Promise<void> {
  await target.evaluate((element) => {
    let column = element.parentElement;
    while (column && column.scrollHeight <= column.clientHeight) column = column.parentElement;
    if (!column) throw new Error('the page does not scroll');
    const gap = 24;
    column.scrollTop += element.getBoundingClientRect().top - column.getBoundingClientRect().top - gap;
  });
}

/** Each screen: its name, where it is (and what to do there first), and what shows it has loaded. */
const screens: {
  name: string;
  path: string;
  open?: (page: Page) => Promise<void>;
  ready: (page: Page) => Locator;
}[] = [
  {
    name: 'task',
    path: '/p/PAY/PAY-142',
    ready: (page) => page.getByText('The on-call runbook describes the alert'),
  },
  {
    name: 'pr',
    // The request sits above the criteria and the move it caused in the activity below them: scrolled to the
    // request, one picture shows both.
    path: '/p/PAY/PAY-13',
    open: (page) => scrollToTop(page.getByText('Pull requests', { exact: true })),
    ready: (page) => page.getByText('#47').first(),
  },
  {
    name: 'waves',
    // The milestone's address carries its id, so the shot opens it from the list.
    path: '/p/PAY/milestones',
    open: (page) => page.getByRole('link', { name: 'Payouts v2' }).click(),
    ready: (page) => page.getByRole('heading', { level: 1, name: 'Payouts v2' }),
  },
  { name: 'home', path: '', ready: (page) => page.getByRole('heading', { level: 1, name: 'Home' }) },
  { name: 'inbox', path: '/inbox', ready: (page) => page.getByRole('heading', { level: 1, name: 'Inbox' }) },
];

test.skip(!baseURL, 'run with pnpm site:screenshots');
test.describe.configure({ mode: 'serial' });
test.use({
  baseURL,
  viewport: SIZE,
  deviceScaleFactor: 1,
  locale: 'en-GB',
  timezoneId: 'UTC',
  reducedMotion: 'reduce',
});

for (const screen of screens) {
  test(`${screen.name}: light and dark at ${SIZE.width} × ${SIZE.height}`, async ({ page }) => {
    await page.clock.setFixedTime(SITE_CLOCK);
    await page.goto('/signin');
    await signInAs(page, storeAdmin);
    await page.goto(`/w/${storeWorkspace.slug}${screen.path}`);
    await page.waitForLoadState('networkidle');
    if (screen.open) {
      await screen.open(page);
      await page.waitForLoadState('networkidle');
    }
    await expect(screen.ready(page)).toBeVisible();
    await page.evaluate(() => document.fonts.ready);
    // Nothing hovered or focused: the pointer rests in a corner and the focus leaves the page's controls.
    await page.mouse.move(SIZE.width - 1, SIZE.height - 1);
    await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    mkdirSync(shotsDir, { recursive: true });
    for (const colorScheme of THEMES) {
      await page.emulateMedia({ colorScheme });
      await page.waitForTimeout(600);
      const png = await page.screenshot({ animations: 'disabled', caret: 'hide' });
      writeFileSync(join(shotsDir, `${screen.name}-${colorScheme}.webp`), await toWebp(png));
    }
  });
}
