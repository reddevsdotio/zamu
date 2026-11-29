// Zamu for desktop end to end (0.14.0), with Playwright's Electron support against the stack's server. The app
// starts with an empty user data folder (ZAMU_DESKTOP_USER_DATA) and its own XDG_STATE_HOME: the first-launch
// page adds http://localhost:3100 after checking its /api/healthz, and Ana signs in on the server's own page in
// the window. An agent mentions her through the API, and within one 30-second poll the main process shows an
// OS notification (Electron's Notification is replaced by a recorder in the main process); clicking it opens
// the task with ?n=. A second launch with a zamu:// link hands the link to the running app, which opens that
// task. The marker file for `zamu open` is in place. With the stack's web container stopped, the window shows
// the app's offline page, and Try again brings the server back once it answers.
//
// It runs the built app with `electron apps/desktop`, not the packed one: the packed app's fuses turn off the
// Node inspector flags Playwright attaches with, and onlyLoadAppFromAsar keeps it from loading another folder.
// The build is the same code electron-builder packs (dist/main, dist/preload, renderer/dist).
//
// On Linux without a display it starts its own Xvfb. It skips with a message when E2E_SKIP_DESKTOP=1, and
// outside CI when Electron can't start here (no display server, no GTK). Its own Playwright project runs it
// last, because it stops the web container for a while. E2E_DESKTOP_SHOTS=<folder> also writes the screenshots
// there, in light and dark.
import { type ChildProcess, execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  _electron,
  type BrowserContext,
  type ElectronApplication,
  expect,
  type Page,
  type TestInfo,
  test,
} from '@playwright/test';
import { addAgent, admin, api, settle, signInAsAdmin, w, workspaceSlug } from './session';
import { baseURL, mainStack, repoRoot } from './stack';

const desktopDir = join(repoRoot, 'apps', 'desktop');
const builtFiles = [
  join(desktopDir, 'dist', 'main', 'index.cjs'),
  join(desktopDir, 'dist', 'preload', 'server.cjs'),
  join(desktopDir, 'dist', 'preload', 'app.cjs'),
  join(desktopDir, 'renderer', 'dist', 'index.html'),
];

const project = { name: 'Desktop', key: 'DSK' };
const tasks = {
  mention: { key: 'DSK-1', title: 'Rotate the payout signing key' },
  link: { key: 'DSK-2', title: 'Check the refund export for March' },
} as const;
const agentName = 'desktop-agent';
const serverHost = new URL(baseURL).host;
/** The page of the app's own UI (first launch, offline) and its URL prefix. */
const APP_ORIGIN = 'app://zamu';

/** What the recorder in the main process keeps of each notification shown. */
interface ShownNotification {
  title: string;
  body: string;
}

let electronApp: ElectronApplication | undefined;
let electronPath = '';
let context: BrowserContext | undefined;
let browserPage: Page;
let agentKey = '';
let xvfb: ChildProcess | undefined;
let display: string | undefined;
let webStopped = false;
const temp: { root: string; userData: string; state: string } = { root: '', userData: '', state: '' };
const mainLog: string[] = [];

/** A notification only the session's people and agents could have written: the mention's text. */
const mentionText = 'Can you rotate it before the release? From the desktop smoke test.';

test.describe.configure({ mode: 'serial' });

/** The window's view whose URL starts with `prefix`; each view is a page of the app's one context. */
async function viewAt(prefix: string, timeout = 20_000): Promise<Page> {
  const app = electronApp as ElectronApplication;
  const deadline = Date.now() + timeout;
  for (;;) {
    const found = app
      .context()
      .pages()
      .find((page) => page.url().startsWith(prefix));
    if (found) return found;
    if (Date.now() > deadline) {
      const urls = app
        .context()
        .pages()
        .map((page) => page.url());
      throw new Error(`no view at ${prefix} (views: ${urls.join(', ') || 'none'})`);
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
}

/** Attaches a screenshot of a view and, with E2E_DESKTOP_SHOTS, writes it there too. */
async function shot(testInfo: TestInfo, page: Page, name: string): Promise<void> {
  await page.waitForTimeout(400);
  const body = await page.screenshot();
  await testInfo.attach(name, { body, contentType: 'image/png' });
  const folder = process.env.E2E_DESKTOP_SHOTS;
  if (folder) {
    mkdirSync(folder, { recursive: true });
    writeFileSync(join(folder, `${name}.png`), body);
  }
}

/**
 * Light and dark screenshots of one view. The app's pages and the web app follow prefers-color-scheme while
 * their theme is "system", so the view's colour scheme is emulated rather than the app's setting changed.
 */
async function shots(testInfo: TestInfo, page: Page, name: string): Promise<void> {
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme });
    await shot(testInfo, page, `${name}-${colorScheme}`);
  }
  await page.emulateMedia({ colorScheme: null });
}

/** The agent's REST call with its key, in the spec's workspace. */
async function asAgent<T>(method: 'GET' | 'POST', path: string, data?: unknown): Promise<T> {
  const response = await fetch(`${baseURL}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${agentKey}`,
      'x-zamu-workspace': workspaceSlug,
      ...(data === undefined ? {} : { 'content-type': 'application/json' }),
    },
    body: data === undefined ? undefined : JSON.stringify(data),
  });
  const text = await response.text();
  expect(response.ok, `${method} ${path}: ${response.status} ${text}`).toBe(true);
  return JSON.parse(text) as T;
}

/** Finished /inbox/count requests of the main process (the poller), counted by the session.fetch spy. */
async function countPolls(): Promise<number> {
  return (electronApp as ElectronApplication).evaluate(
    () => (globalThis as unknown as { __zamuCountPolls: number }).__zamuCountPolls,
  );
}

async function shownNotifications(): Promise<ShownNotification[]> {
  return (electronApp as ElectronApplication).evaluate(() =>
    (globalThis as unknown as { __zamuShown: ShownNotification[] }).__zamuShown.map(({ title, body }) => ({
      title,
      body,
    })),
  );
}

/** Starts Xvfb on a free display; returns its number. */
async function startXvfb(): Promise<string> {
  const child = spawn('Xvfb', ['-displayfd', '3', '-screen', '0', '1280x1024x24', '-nolisten', 'tcp'], {
    stdio: ['ignore', 'ignore', 'ignore', 'pipe'],
  });
  xvfb = child;
  const pipe = child.stdio[3] as NodeJS.ReadableStream;
  return new Promise((resolve, reject) => {
    let text = '';
    const timer = setTimeout(() => reject(new Error('Xvfb did not report a display within 10 s')), 10_000);
    child.once('error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
    pipe.on('data', (chunk: Buffer) => {
      text += chunk.toString();
      if (text.includes('\n')) {
        clearTimeout(timer);
        resolve(`:${text.trim()}`);
      }
    });
  });
}

function onPath(command: string): boolean {
  try {
    execFileSync('sh', ['-c', `command -v ${command}`], { stdio: 'ignore' });
    return true;
  } catch {
    return false;
  }
}

/** Electron's own startup failures: no display server, missing system libraries. */
const CANNOT_START =
  /libgtk|error while loading shared libraries|Missing X server|cannot open display|\$DISPLAY|Failed to connect to the X server/i;

function launchEnv(): Record<string, string> {
  const env: Record<string, string> = {};
  for (const [name, value] of Object.entries(process.env)) if (value !== undefined) env[name] = value;
  return {
    ...env,
    ...(display ? { DISPLAY: display } : {}),
    ZAMU_DESKTOP_USER_DATA: temp.userData,
    XDG_STATE_HOME: temp.state,
    XDG_CONFIG_HOME: join(temp.root, 'config'),
    XDG_DATA_HOME: join(temp.root, 'data'),
    XDG_CACHE_HOME: join(temp.root, 'cache'),
  };
}

/** Skips the spec and says why on the console too: the list reporter shows no skip reasons. */
function skipAll(reason: string): void {
  console.log(`[e2e] skipping the desktop app spec: ${reason}`);
  test.skip(true, reason);
}

/** --no-sandbox: Electron from node_modules has no setuid sandbox helper, and CI runners restrict user namespaces. */
const electronArgs = process.platform === 'linux' ? ['--no-sandbox'] : [];

test.beforeAll(async ({ browser }, testInfo) => {
  if (process.env.E2E_SKIP_DESKTOP === '1') skipAll('E2E_SKIP_DESKTOP=1');
  testInfo.setTimeout(300_000);
  const inCI = Boolean(process.env.CI);

  if (process.env.E2E_SKIP_BUILD !== '1') {
    console.log('[e2e] building Zamu for desktop');
    execFileSync('pnpm', ['--filter', 'zamu-desktop', 'build'], {
      cwd: repoRoot,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  }
  const missing = builtFiles.filter((file) => !existsSync(file));
  if (missing.length > 0) {
    skipAll(`Zamu for desktop is not built (${missing.join(', ')}): run pnpm --filter zamu-desktop build`);
  }

  try {
    electronPath = createRequire(join(desktopDir, 'package.json'))('electron') as string;
  } catch (error) {
    const message = `Electron is not installed in apps/desktop: ${(error as Error).message}`;
    if (inCI) throw new Error(message);
    skipAll(message);
  }

  if (process.platform === 'linux' && !process.env.DISPLAY && !process.env.WAYLAND_DISPLAY) {
    if (onPath('Xvfb')) {
      display = await startXvfb();
    } else {
      const message = 'No display and no Xvfb: install Xvfb or run the spec under xvfb-run -a';
      if (inCI) throw new Error(message);
      skipAll(message);
    }
  }

  // Playwright reports a binary that can't load only as "Process failed to launch!", so ask Electron for its
  // version first: a missing system library (libgtk-3.so.0) shows up here with its name.
  const probe = spawnSync(electronPath, ['--version', ...electronArgs], {
    encoding: 'utf8',
    timeout: 30_000,
    env: { ...process.env, ...(display ? { DISPLAY: display } : {}) },
  });
  const probeOutput = `${probe.stderr ?? ''}${probe.error?.message ?? ''}`;
  if (probe.status !== 0 && !inCI && CANNOT_START.test(probeOutput)) {
    skipAll(`Electron can't start here: ${probeOutput.split('\n').find((line) => CANNOT_START.test(line))}`);
  }

  temp.root = mkdtempSync(join(tmpdir(), 'zamu-e2e-desktop-'));
  temp.userData = join(temp.root, 'user-data');
  temp.state = join(temp.root, 'state');

  // The server side: a project with two tasks and an agent, the other member who mentions Ana.
  context = await browser.newContext({ baseURL, permissions: ['clipboard-read', 'clipboard-write'] });
  browserPage = await context.newPage();
  await signInAsAdmin(browserPage);
  await api(browserPage.request, 'POST', '/projects', project, { workspace: workspaceSlug });
  for (const task of Object.values(tasks)) {
    await api(
      browserPage.request,
      'POST',
      '/tasks',
      { project: project.key, title: task.title },
      { workspace: workspaceSlug },
    );
  }
  agentKey = await addAgent(browserPage, agentName, [project.key]);

  electronApp = await _electron.launch({
    executablePath: electronPath,
    args: [desktopDir, ...electronArgs],
    env: launchEnv(),
    timeout: 60_000,
  });
  const record = (chunk: Buffer) => mainLog.push(...chunk.toString().split('\n').filter(Boolean));
  electronApp.process().stdout?.on('data', record);
  electronApp.process().stderr?.on('data', record);

  // Record notifications instead of showing them, and count the poller's finished /inbox/count requests.
  await electronApp.evaluate(({ Notification, session }) => {
    const scope = globalThis as unknown as { __zamuShown: unknown[]; __zamuCountPolls: number };
    scope.__zamuShown = [];
    scope.__zamuCountPolls = 0;
    Notification.isSupported = () => true;
    Notification.prototype.show = function show(this: Electron.Notification) {
      scope.__zamuShown.push(this);
    };
    const proto = Object.getPrototypeOf(session.defaultSession) as Electron.Session;
    const fetchOf = proto.fetch;
    proto.fetch = async function fetch(this: Electron.Session, input, init) {
      const response = await fetchOf.call(this, input, init);
      const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
      if (url.includes('/api/v1/inbox/count') && response.ok) scope.__zamuCountPolls += 1;
      return response;
    };
  });
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object pattern as the first argument.
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status === testInfo.expectedStatus || !electronApp) return;
  for (const page of electronApp.context().pages()) {
    try {
      await testInfo.attach(`view at failure: ${page.url()}`, {
        body: await page.screenshot(),
        contentType: 'image/png',
      });
    } catch {
      // A view that is closing has nothing to show.
    }
  }
});

test.afterAll(async () => {
  if (webStopped) {
    mainStack.compose(['start', 'web'], { quiet: true });
    await mainStack.waitForHealthy();
  }
  await electronApp?.close().catch(() => undefined);
  await context?.close();
  xvfb?.kill();
  if (temp.root) rmSync(temp.root, { recursive: true, force: true });
  // The main process's output, for a failure report (in the test results folder).
  if (mainLog.length > 0) {
    const testInfo = test.info();
    const path = testInfo.outputPath('main-process.log');
    writeFileSync(path, `${mainLog.join('\n')}\n`);
    await testInfo.attach('main process log', { path, contentType: 'text/plain' });
  }
});

test('first launch: the app adds the stack’s server after checking it, and Ana signs in in the window', async () => {
  const testInfo = test.info();
  const welcome = await viewAt(APP_ORIGIN);
  await expect(welcome.getByRole('heading', { name: 'Add your Zamu server' })).toBeVisible();
  await shots(testInfo, welcome, 'first-launch');

  // An address with nothing behind it is refused before anything is saved.
  const address = welcome.getByRole('textbox', { name: 'Server address' });
  await address.fill('localhost:9');
  await welcome.getByRole('button', { name: 'Add server' }).click();
  await expect(welcome.getByText(/^Can’t reach localhost:9\. Check the spelling/)).toBeVisible({
    timeout: 15_000,
  });
  await shots(testInfo, welcome, 'first-launch-unreachable');

  await address.fill(serverHost);
  await welcome.getByRole('button', { name: 'Add server' }).click();
  await expect(welcome.getByText(`Found ${serverHost}`)).toBeVisible({ timeout: 15_000 });

  // The server's own sign-in page opens in the window, in the server's session.
  const server = await viewAt(`${baseURL}/signin`);
  await settle(server);
  await expect(server.locator('html')).toHaveAttribute('data-desktop', /^(linux|mac|win)$/);
  for (let attempt = 1; ; attempt += 1) {
    await server.getByLabel('Email').fill(admin.email);
    await server.getByLabel('Password').fill(admin.password);
    await server.getByRole('button', { name: 'Sign in' }).click();
    try {
      await expect(server).toHaveURL(/\/w\/[^/]+/, { timeout: 15_000 });
      break;
    } catch (error) {
      // Better Auth allows 3 sign-ins per address in 10 seconds, and the setup above signed in too.
      if (attempt === 3) throw error;
      await server.waitForTimeout(10_500);
    }
  }

  // The Inbox of the spec's workspace. The poller follows the workspace in the window's address and reads the
  // Inbox once right away; a notification is shown only for what arrives after that first read.
  const landedIn = decodeURIComponent(new URL(server.url()).pathname.split('/')[2] ?? '');
  const polls = await countPolls();
  await server.goto(`${baseURL}${w('/inbox')}`);
  await settle(server);
  await expect(server.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible();
  await expect.poll(countPolls, { timeout: 15_000 }).toBeGreaterThan(landedIn === workspaceSlug ? 0 : polls);
  await shots(testInfo, server, 'server-inbox');

  // The bridge tells the page which servers the app has.
  const servers = await server.evaluate(() =>
    (window as { zamuDesktop?: { servers(): Promise<unknown> } }).zamuDesktop?.servers(),
  );
  expect(servers).toEqual([expect.objectContaining({ url: baseURL, active: true })]);
  const saved = JSON.parse(readFileSync(join(temp.userData, 'servers.json'), 'utf8')) as {
    servers: { url: string; workspace?: string }[];
  };
  expect(saved.servers).toEqual([expect.objectContaining({ url: baseURL, workspace: workspaceSlug })]);
});

test('a mention through the API becomes an OS notification within a poll, and clicking it opens the task', async () => {
  test.setTimeout(120_000);
  const comment = await asAgent<{ id: string }>('POST', `/tasks/${tasks.mention.key}/comments`, {
    body: `@${admin.email} ${mentionText}`,
  });
  expect(comment.id).toBeTruthy();

  // The window polls every 30 seconds.
  await expect
    .poll(shownNotifications, { timeout: 75_000, intervals: [1_000] })
    .toEqual([{ title: `${agentName} mentioned you · ${tasks.mention.key}`, body: expect.any(String) }]);
  expect((await shownNotifications())[0]?.body).toContain(mentionText);

  // The Inbox in the window has it too.
  const server = await viewAt(baseURL);
  await server.reload();
  await settle(server);
  await expect(
    server.locator('[data-notification="mention"]').filter({ hasText: tasks.mention.key }),
  ).toHaveAttribute('data-unread', 'true');
  await shots(test.info(), server, 'server-inbox-unread');

  await (electronApp as ElectronApplication).evaluate(() => {
    const [first] = (globalThis as unknown as { __zamuShown: Electron.Notification[] }).__zamuShown;
    first?.emit('click');
  });
  await expect(server).toHaveURL(
    new RegExp(
      `/w/${workspaceSlug}/p/${project.key}/${tasks.mention.key}\\?n=[0-9a-f-]+&comment=${comment.id}$`,
    ),
    { timeout: 15_000 },
  );
  await expect(server.getByRole('heading', { name: tasks.mention.title })).toBeVisible();
});

test('a zamu:// link from a second launch opens the task in the running app; the marker file is written', async () => {
  const link = `zamu://${serverHost}${w(`/p/${project.key}/${tasks.link.key}`)}`;
  // The single-instance lock hands the second launch's command line to the running app, and it quits.
  const second = spawn(electronPath, [desktopDir, ...electronArgs, link], {
    env: launchEnv(),
    stdio: 'ignore',
  });
  const code = await new Promise<number | null>((resolve) => second.once('exit', resolve));
  expect(code).toBe(0);

  const server = await viewAt(baseURL);
  await expect(server).toHaveURL(`${baseURL}${w(`/p/${project.key}/${tasks.link.key}`)}`, {
    timeout: 15_000,
  });
  await expect(server.getByRole('heading', { name: tasks.link.title })).toBeVisible();

  // `zamu open` reads this file to hand links to the app.
  const marker = JSON.parse(readFileSync(join(temp.state, 'zamu', 'desktop.json'), 'utf8')) as unknown;
  const version = await (electronApp as ElectronApplication).evaluate(({ app }) => app.getVersion());
  expect(marker).toEqual({ version, scheme: 'zamu' });
});

test('the offline page while the web container is stopped, and the server again after Try again', async () => {
  const testInfo = test.info();
  test.setTimeout(180_000);
  const server = await viewAt(baseURL);
  mainStack.compose(['stop', 'web'], { quiet: true });
  webStopped = true;

  // The next page load fails: the window shows the app's offline page instead.
  await server.goto(`${baseURL}${w('/inbox')}`).catch(() => undefined);
  const offline = await viewAt(`${APP_ORIGIN}/offline`);
  await expect(offline.getByRole('heading', { name: `Can’t reach ${serverHost}` })).toBeVisible({
    timeout: 15_000,
  });
  await expect(offline.getByText(/Trying again in \d+ seconds?\./)).toBeVisible();
  await shots(testInfo, offline, 'offline');

  mainStack.compose(['start', 'web'], { quiet: true });
  await mainStack.waitForHealthy();
  webStopped = false;
  await offline.getByRole('button', { name: /Try again/ }).click();
  await expect(server).toHaveURL(`${baseURL}${w('/inbox')}`, { timeout: 30_000 });
  await expect(server.getByRole('heading', { level: 1, name: 'Inbox' })).toBeVisible({ timeout: 15_000 });

  // Nothing in the main process failed along the way.
  expect(mainLog.filter((line) => /before initialization|Uncaught|Unhandled|TypeError/.test(line))).toEqual(
    [],
  );
});
