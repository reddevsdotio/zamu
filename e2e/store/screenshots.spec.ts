// Store screenshots of Zamu for desktop: five screens of the seeded Northwind workspace, each in light and dark,
// taken from the app's window at a content size of 1440 × 860 and scale 1. The slots are the ones
// apps/desktop/store/intake-definitions.json declares (board-light, board-dark and so on), and the files are
// written as <slot>.png to STORE_SHOTS_DIR (default test-results/store-screenshots/<platform>).
//
// With INTAKE_PASS set to an open store pass of this OS (0.15.0/linux/store), the spec checks the intake CLI and
// the pass before it starts, then pushes every shot to its slot (intake.ts). Without it, nothing leaves the
// machine.
//
// It runs the built app with `electron apps/desktop` against the server server.ts starts, as desktop.spec.ts
// does, and on Linux without a display it starts its own Xvfb, large enough for the window. Run it with
// `pnpm store:screenshots`; e2e/README.md covers hosts without GTK.
import { type ChildProcess, spawn } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, type ElectronApplication, expect, type Locator, type Page, test } from '@playwright/test';
import { repoRoot } from '../stack';
import { checkIntake, intakePlatform, pushShot } from './intake';
import { storeAdmin, storeWorkspace } from './server';

const SIZE = { width: 1440, height: 860 };
const desktopDir = join(repoRoot, 'apps', 'desktop');
const builtFiles = [
  join(desktopDir, 'dist', 'main', 'index.cjs'),
  join(desktopDir, 'dist', 'preload', 'server.cjs'),
  join(desktopDir, 'dist', 'preload', 'app.cjs'),
  join(desktopDir, 'renderer', 'dist', 'index.html'),
];
const platform = intakePlatform();
const pass = process.env.INTAKE_PASS?.trim() || undefined;
const shotsDir = resolve(
  repoRoot,
  process.env.STORE_SHOTS_DIR ?? join('test-results', 'store-screenshots', platform),
);
const baseURL = process.env.STORE_BASE_URL ?? '';
const w = (path: string) => `${baseURL}/w/${storeWorkspace.slug}${path}`;

/** Each screen: its slot prefix, where it is (and the click that opens it), and what shows it has loaded. */
const screens: {
  slot: string;
  path: string;
  open?: (page: Page) => Promise<void>;
  ready: (page: Page) => Locator;
}[] = [
  {
    slot: 'board',
    path: '/p/PAY?view=board',
    ready: (page) => page.getByRole('region', { name: /^In review, \d+ tasks$/ }),
  },
  {
    slot: 'task',
    path: '/p/PAY/PAY-120',
    ready: (page) => page.getByRole('heading', { level: 1, name: 'Retry failed payouts' }),
  },
  {
    slot: 'milestone',
    // The milestone's address carries its id, so the shot opens it from the list.
    path: '/p/PAY/milestones',
    open: (page) => page.getByRole('link', { name: 'Payouts v2' }).click(),
    ready: (page) => page.getByRole('heading', { level: 1, name: 'Payouts v2' }),
  },
  { slot: 'inbox', path: '/inbox', ready: (page) => page.getByRole('heading', { level: 1, name: 'Inbox' }) },
  { slot: 'home', path: '', ready: (page) => page.getByRole('heading', { level: 1, name: 'Home' }) },
];
const themes = ['light', 'dark'] as const;
const slots = screens.flatMap((screen) => themes.map((theme) => `${screen.slot}-${theme}`));

let app: ElectronApplication | undefined;
let view: Page;
let xvfb: ChildProcess | undefined;
let tempRoot = '';
const written: string[] = [];

test.describe.configure({ mode: 'serial' });

/** Width and height of a PNG, from its IHDR chunk. */
function pngSize(body: Buffer): { width: number; height: number } {
  return { width: body.readUInt32BE(16), height: body.readUInt32BE(20) };
}

/** Starts Xvfb on a free display with a screen larger than the window; returns the display. */
async function startXvfb(): Promise<string> {
  const child = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1920x1200x24', '-nolisten', 'tcp'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  });
  xvfb = child;
  const pipe = child.stdio[3] as NodeJS.ReadableStream;
  return new Promise((resolveDisplay, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('Xvfb did not report a display within 10 s')), 10_000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(new Error(`Xvfb could not start (${error.message}): install it or run under xvfb-run -a`));
    });
    pipe.on('data', (chunk: Buffer) => {
      text += chunk.toString();
      if (text.includes('\n')) {
        clearTimeout(timer);
        resolveDisplay(`:${text.trim()}`);
      }
    });
  });
}

/** The window's view whose URL starts with `prefix`, once it is there: each view is a page of the app. */
async function viewAt(prefix: string): Promise<Page> {
  const find = () =>
    (app as ElectronApplication)
      .context()
      .pages()
      .find((page) => page.url().startsWith(prefix));
  await expect
    .poll(() => find() !== undefined, { timeout: 20_000, message: `a view at ${prefix}` })
    .toBe(true);
  return find() as Page;
}

test.beforeAll(async () => {
  test.setTimeout(180_000);
  if (!baseURL)
    throw new Error('STORE_BASE_URL is not set: run this spec with -c e2e/store/playwright.config.ts');
  // Fail before the first shot when the shots could not be pushed.
  if (pass) checkIntake(pass, slots);
  const missing = builtFiles.filter((file) => !existsSync(file));
  if (missing.length > 0)
    throw new Error(`Zamu for desktop is not built: run pnpm --filter zamu-desktop build`);

  let display: string | undefined;
  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    display = await startXvfb();
  }
  tempRoot = mkdtempSync(join(tmpdir(), 'zamu-store-'));
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
  const electronPath = createRequire(join(desktopDir, 'package.json'))('electron') as string;
  app = await _electron.launch({
    executablePath: electronPath,
    // Scale 1 so a shot is 1440 × 860 pixels on a HiDPI screen too.
    args: [
      desktopDir,
      '--force-device-scale-factor=1',
      ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
    ],
    env: {
      ...env,
      ...(display ? { DISPLAY: display } : {}),
      ZAMU_DESKTOP_USER_DATA: join(tempRoot, 'user-data'),
      XDG_STATE_HOME: join(tempRoot, 'state'),
      XDG_CONFIG_HOME: join(tempRoot, 'config'),
      XDG_DATA_HOME: join(tempRoot, 'data'),
      XDG_CACHE_HOME: join(tempRoot, 'cache'),
    },
    timeout: 60_000,
  });

  // First launch: add the store server, then sign in on its own page in the window.
  const welcome = await viewAt('app://zamu');
  await expect(welcome.getByRole('heading', { name: 'Add your Zamu server' })).toBeVisible({
    timeout: 20_000,
  });
  await welcome.getByRole('textbox', { name: 'Server address' }).fill(new URL(baseURL).host);
  await welcome.getByRole('button', { name: 'Add server' }).click();
  view = await viewAt(`${baseURL}/signin`);
  await view.waitForLoadState('networkidle');
  await view.getByLabel('Email').fill(storeAdmin.email);
  await view.getByLabel('Password').fill(storeAdmin.password);
  await view.getByRole('button', { name: 'Sign in' }).click();
  await expect(view).toHaveURL(new RegExp(`/w/${storeWorkspace.slug}`), { timeout: 20_000 });

  await app.evaluate(({ BaseWindow }, size) => {
    const [window] = BaseWindow.getAllWindows();
    window?.setContentSize(size.width, size.height);
  }, SIZE);
  await expect
    .poll(() => view.evaluate(() => [window.innerWidth, window.innerHeight, window.devicePixelRatio]))
    .toEqual([SIZE.width, SIZE.height, 1]);
  mkdirSync(shotsDir, { recursive: true });
});

test.afterAll(async () => {
  await app?.close().catch(() => undefined);
  xvfb?.kill();
  if (tempRoot) rmSync(tempRoot, { recursive: true, force: true });
});

for (const screen of screens) {
  test(`${screen.slot}: light and dark at ${SIZE.width} × ${SIZE.height}`, async () => {
    await view.goto(w(screen.path));
    await view.waitForLoadState('networkidle');
    if (screen.open) {
      await screen.open(view);
      await view.waitForLoadState('networkidle');
    }
    await expect(screen.ready(view)).toBeVisible();
    // Nothing hovered or focused: the pointer rests in a corner and the focus leaves the page's controls.
    await view.mouse.move(SIZE.width - 1, SIZE.height - 1);
    await view.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
    for (const colorScheme of themes) {
      await view.emulateMedia({ colorScheme });
      await view.waitForTimeout(600);
      const body = await view.screenshot();
      expect(pngSize(body)).toEqual(SIZE);
      const slot = `${screen.slot}-${colorScheme}`;
      const file = join(shotsDir, `${slot}.png`);
      writeFileSync(file, body);
      written.push(slot);
      await test.info().attach(slot, { body, contentType: 'image/png' });
    }
    await view.emulateMedia({ colorScheme: null });
  });
}

test('pushes the shots to Capture Intake when INTAKE_PASS is set', async () => {
  test.skip(!pass, 'INTAKE_PASS is not set');
  expect(written).toEqual(slots);
  for (const slot of slots) {
    const file = join(shotsDir, `${slot}.png`);
    expect(pngSize(readFileSync(file))).toEqual(SIZE);
    console.log(`[store] ${pushShot(pass as string, slot, file)}`);
  }
});
