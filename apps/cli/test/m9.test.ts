// M9 from the CLI, in-process against a fake server: zamu inbox (unread by default, --all, --limit and
// --cursor paging, the human lines and the zamu.v1.inbox envelope), zamu inbox read by ids and --all
// (zamu.v1.inbox.read), and zamu open with and without the desktop app's marker file, --browser,
// --print, an unknown key, a task of another project and the address built from the login's server
// and workspace. The fake holds the Inbox of the contract fixtures and answers as the API does; the
// openUrl hook records what would have opened.
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  type CliData,
  type CliResultName,
  type Notification,
  parseCliOutput,
  type Task,
  WORKSPACE_HEADER,
} from '@zamu/contracts';
import { inboxPageFixture, meFixture, notificationIds, taskFixture } from '@zamu/contracts/testing/fixtures';
import { beforeEach, describe, expect, it } from 'vitest';
import { notificationText, notificationWhat, notificationWho } from '../src/commands/inbox';
import { desktopMarkerPath, flatpakDesktopMarkerPath } from '../src/commands/open';
import { INSTRUCTIONS } from '../src/instructions';
import type { CliIo } from '../src/io';
import { main } from '../src/main';
import { openCommand } from '../src/opener';

const URL = 'http://zamu.test';
const KEY = 'zamu_live_m9m9m9m9m9m9m9m9m9m9';
/** The fake clock: every relative time counts from here. */
const NOW = Date.parse('2026-11-28T10:00:00.000Z');

/** JSON round trip: the fixtures hold Dates, the wire holds strings. */
const wire = <T>(value: unknown): T => JSON.parse(JSON.stringify(value)) as T;

interface Seen {
  method: string;
  path: string;
  search: URLSearchParams;
  body: Record<string, unknown> | null;
  workspace: string | null;
}

let home: string;
let requests: Seen[];
let opened: string[];
let openFails: boolean;
let notifications: Notification[];
let tasks: Map<string, Task>;
const workspace = { ...meFixture.workspace, slug: 'acme' };

beforeEach(async () => {
  home = await mkdtemp(join(tmpdir(), 'zamu-cli-m9-'));
  requests = [];
  opened = [];
  openFails = false;
  notifications = wire<Notification[]>(inboxPageFixture.items);
  const pay = wire<Task>(taskFixture);
  tasks = new Map([
    ['PAY-142', pay],
    ['WEB-7', { ...pay, key: 'WEB-7', number: 7, project: { ...pay.project, key: 'WEB', name: 'Website' } }],
  ]);
  return () => rm(home, { recursive: true, force: true });
});

function problem(status: number, code: string, detail: string) {
  return Response.json({ type: 'about:blank', title: code, status, code, detail }, { status });
}

async function server(request: Request): Promise<Response> {
  const url = new globalThis.URL(request.url);
  const path = url.pathname.replace(/^\/api\/v1/, '');
  const body = request.method === 'GET' ? null : ((await request.json()) as Record<string, unknown>);
  requests.push({
    method: request.method,
    path,
    search: url.searchParams,
    body,
    workspace: request.headers.get(WORKSPACE_HEADER),
  });
  expect(request.headers.get('authorization')).toBe(`Bearer ${KEY}`);
  const unread = () => notifications.filter((item) => item.readAt === null).length;

  if (request.method === 'GET' && path === '/me') return Response.json({ ...meFixture, workspace });
  if (request.method === 'GET' && path === '/inbox') {
    const tab = url.searchParams.get('tab') ?? 'unread';
    const limit = Number(url.searchParams.get('limit') ?? 50);
    const start = Number(url.searchParams.get('cursor') ?? 0);
    const rows = notifications.filter((item) => tab === 'all' || item.readAt === null);
    const items = rows.slice(start, start + limit);
    const next = start + limit < rows.length ? String(start + limit) : null;
    return Response.json({ items, nextCursor: next, unread: unread() });
  }
  if (request.method === 'POST' && (path === '/inbox/read' || path === '/inbox/read-all')) {
    const before = path === '/inbox/read-all' ? Date.parse(String(body?.before)) : null;
    const wanted = new Set((body?.ids as string[] | undefined) ?? []);
    const ids: string[] = [];
    for (const item of notifications) {
      if (item.readAt !== null) continue;
      if (before === null ? !wanted.has(item.id) : Date.parse(item.createdAt) >= before) continue;
      item.readAt = new Date(NOW).toISOString();
      ids.push(item.id);
    }
    return Response.json({ marked: ids.length, ids });
  }
  const task = /^\/tasks\/([^/]+)$/.exec(path);
  if (request.method === 'GET' && task) {
    const found = tasks.get(decodeURIComponent(task[1] as string).toUpperCase());
    return found ? Response.json(found) : problem(404, 'NOT_FOUND', `No task ${task[1]}`);
  }
  return problem(404, 'NOT_FOUND', `No route ${request.method} ${path}`);
}

interface RunOptions {
  env?: Record<string, string | undefined>;
  tty?: boolean;
  columns?: number;
}

async function zamu(args: string[], options: RunOptions = {}) {
  const out: string[] = [];
  const err: string[] = [];
  const io: CliIo = {
    stdout: (text) => out.push(text),
    stderr: (text) => err.push(text),
    readStdin: async () => '',
    env: {
      XDG_CONFIG_HOME: join(home, 'config'),
      XDG_STATE_HOME: join(home, 'state'),
      ZAMU_URL: URL,
      ZAMU_KEY: KEY,
      ZAMU_MACHINE: 'laptop',
      ...options.env,
    },
    homeDir: home,
    cwd: home,
    isTTY: options.tty ?? false,
    ...(options.columns ? { columns: options.columns } : {}),
    now: () => NOW,
    fetch: server,
    openUrl: async (url) => {
      if (openFails) throw new Error('spawn xdg-open ENOENT');
      opened.push(url);
    },
  };
  const code = await main(args, io);
  return { code, stdout: out.join(''), stderr: err.join('') };
}

type RunResult = Awaited<ReturnType<typeof zamu>>;

function ok<N extends CliResultName>(result: RunResult, name: N): CliData<N> {
  expect(result.code, result.stdout + result.stderr).toBe(0);
  expect(result.stdout.trim().split('\n'), 'one JSON line').toHaveLength(1);
  return (parseCliOutput(JSON.parse(result.stdout), name) as { data: CliData<N> }).data;
}

function failed(result: RunResult, exitCode: number, code: string) {
  expect(result.code, result.stdout + result.stderr).toBe(exitCode);
  const error = parseCliOutput(JSON.parse(result.stdout), 'error').data;
  expect(error.code).toBe(code);
  return error;
}

async function writeMarker(contents: string, where: 'host' | 'flatpak' = 'host') {
  const io = { env: { XDG_STATE_HOME: join(home, 'state') }, homeDir: home };
  const path = where === 'host' ? desktopMarkerPath(io) : flatpakDesktopMarkerPath(io);
  await mkdir(join(path, '..'), { recursive: true });
  await writeFile(path, contents);
}

/** A stored login (zamu login writes the same file) on another server and workspace. */
async function storeLogin(url: string, slug: string) {
  await mkdir(join(home, 'config', 'zamu'), { recursive: true });
  const login = { url, key: KEY, workspace: { ...workspace, slug, name: 'Northwind' }, default: true };
  await writeFile(
    join(home, 'config', 'zamu', 'config.json'),
    JSON.stringify({ version: 2, logins: [login] }),
  );
}

const inboxCalls = () => requests.filter((one) => one.path.startsWith('/inbox'));

describe('zamu inbox --json', () => {
  it('reads the first 50 unread by default and prints the zamu.v1.inbox envelope', async () => {
    const data = ok(await zamu(['inbox', '--json']), 'inbox');
    const [call] = inboxCalls();
    expect(call?.search.get('tab')).toBe('unread');
    expect(call?.search.get('limit')).toBe('50');
    expect(data.unread).toBe(6);
    expect(data.items.map((item) => item.id)).not.toContain(notificationIds.assigned);
    expect(data.items).toHaveLength(6);
    expect(data.nextCursor).toBeNull();
  });

  it('pages with --limit and --cursor, and --all includes read rows', async () => {
    const first = ok(await zamu(['inbox', '--all', '--limit', '3', '--json']), 'inbox');
    expect(first.items.map((item) => item.id)).toEqual([
      notificationIds.mention,
      notificationIds.mentionAgain,
      notificationIds.review,
    ]);
    expect(first.nextCursor).toBe('3');
    const last = ok(await zamu(['inbox', '--all', '--limit', '3', '--cursor', '6', '--json']), 'inbox');
    expect(last.items.map((item) => item.id)).toEqual([notificationIds.assigned]);
    expect(last.nextCursor).toBeNull();
    expect(inboxCalls().map((one) => [one.search.get('tab'), one.search.get('limit')])).toEqual([
      ['all', '3'],
      ['all', '3'],
    ]);
  });

  it('refuses a limit outside 1 to 100 before calling the server', async () => {
    const error = failed(await zamu(['inbox', '--limit', '500', '--json']), 1, 'BAD_REQUEST');
    expect(error.issues?.[0]?.path).toBe('limit');
    expect(requests).toEqual([]);
  });
});

describe('zamu inbox (human output)', () => {
  it('lists key, kind in words, who, when, an excerpt and the id, then the unread count and a hint', async () => {
    const result = await zamu(['inbox']);
    expect(result.code, result.stderr).toBe(0);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines[0]).toMatch(/^KEY {6}WHAT {2,}WHO {2,}WHEN {2,}TEXT {2,}ID$/);
    const squeeze = (line: string | undefined) => line?.replace(/ {2,}/g, ' | ');
    expect(lines.slice(1, 7).map(squeeze)).toEqual([
      `PAY-142 | mentioned you | Tomás Berg | 20m ago | Can you check the retry limit before we ship? The bank caps us at five attempts. | ${notificationIds.mention}`,
      // Grouped rows show flat: the second mention of the group is its own line.
      `PAY-142 | mentioned you in a note | Tomás Berg | 30m ago | Comment deleted | ${notificationIds.mentionAgain}`,
      `PAY-142 | needs your review | git | 1h ago | https://git.northwind.test/northwind/payments/pull/88 | ${notificationIds.review}`,
      `PAY-142 | finished: Done | claude-dev for Ana Ruiz | 2h ago | Retries back off from 1 to 32 seconds and stop on 4xx answers. | ${notificationIds.agentFinished}`,
      `PAY-142 | check again 2026-11-28 | Zamu | 4h ago | After the bank replies about the retry cap | ${notificationIds.checkAgain}`,
      `PAY-150 | due 2026-11-28 | Zamu | 4h ago | Payout fees in the docs | ${notificationIds.due}`,
    ]);
    expect(lines[7]).toBe(
      '6 unread. Mark what you handled read: zamu inbox read ID..., or zamu inbox read --all.',
    );
    expect(lines).toHaveLength(8);
    expect(result.stdout).not.toContain('\u001b[');
  });

  it('marks unread rows with a dot under --all and says how to get the next page', async () => {
    const result = await zamu(['inbox', '--all', '--limit', '7']);
    expect(result.code, result.stderr).toBe(0);
    const lines = result.stdout.trimEnd().split('\n');
    expect(lines[1]?.startsWith('•  PAY-142  mentioned you  ')).toBe(true);
    expect(lines[7]?.startsWith('   PAY-142  assigned you')).toBe(true);
    expect(lines[7]).toContain('Ana Ruiz');

    const paged = await zamu(['inbox', '--limit', '2']);
    expect(paged.stdout.trimEnd().split('\n').at(-1)).toBe('More: add --cursor 2');
  });

  it('cuts long excerpts, and fits a terminal by cutting the text column', async () => {
    notifications[0] = { ...(notifications[0] as Notification), excerpt: `${'word '.repeat(60)}end` };
    const piped = await zamu(['inbox']);
    const text = piped.stdout.split('\n')[1] ?? '';
    expect(text).toContain(`${'word '.repeat(19)}word… `);
    expect(text).not.toContain('end');

    const tty = await zamu(['inbox'], { tty: true, columns: 120, env: { NO_COLOR: '1' } });
    for (const line of tty.stdout.split('\n').slice(0, 7)) {
      expect([...line].length, line).toBeLessThanOrEqual(120);
    }
    // The id after the text stays whole.
    expect(tty.stdout).toContain(notificationIds.mention);
  });

  it('says "Nothing new." with no unread and "Nothing here yet." with an empty Inbox', async () => {
    for (const item of notifications) item.readAt = new Date(NOW).toISOString();
    expect((await zamu(['inbox'])).stdout).toBe('Nothing new.\n');
    notifications = [];
    expect((await zamu(['inbox', '--all'])).stdout).toBe('Nothing here yet.\n');
  });

  it('names the actor, the person an agent acts for, git and Zamu', () => {
    const [mention, , review, finished, checkAgain] = notifications as [
      Notification,
      Notification,
      Notification,
      Notification,
      Notification,
    ];
    expect(notificationWho(mention)).toBe('Tomás Berg');
    expect(notificationWho(review)).toBe('git');
    expect(notificationWho(finished)).toBe('claude-dev for Ana Ruiz');
    expect(notificationWho(checkAgain)).toBe('Zamu');
    expect(notificationWhat({ ...finished, statusTo: 'in_review' })).toBe('finished: In review');
    expect(notificationText({ ...mention, excerpt: 'Hi [@Ana Ruiz](mention:abc), look' })).toBe(
      'Hi @Ana Ruiz, look',
    );
    expect(notificationText({ ...finished, summaryFirstLine: null })).toBe(finished.task.title);
  });
});

describe('zamu inbox read', () => {
  it('marks the given ids read and prints zamu.v1.inbox.read', async () => {
    const data = ok(
      await zamu(['inbox', 'read', notificationIds.mention, notificationIds.review, '--json']),
      'inbox.read',
    );
    expect(data).toEqual({ marked: 2, ids: [notificationIds.mention, notificationIds.review] });
    expect(inboxCalls()).toMatchObject([
      {
        method: 'POST',
        path: '/inbox/read',
        body: { ids: [notificationIds.mention, notificationIds.review] },
      },
    ]);
    expect(ok(await zamu(['inbox', '--json']), 'inbox').unread).toBe(4);
  });

  it('says what was skipped in human output', async () => {
    const result = await zamu(['inbox', 'read', notificationIds.mention, notificationIds.assigned]);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toBe(
      'Marked 1 notification read. 1 was read already, or not yours in this workspace.\n',
    );
    const again = await zamu(['inbox', 'read', notificationIds.mention]);
    expect(again.stdout).toBe(
      "Nothing to mark: those are read already, or aren't yours in this workspace.\n",
    );
  });

  it('--all marks every unread notification created before now', async () => {
    const late = { ...(notifications[0] as Notification), id: '0190a1b2-c3d4-7e5f-8a9b-0c1d2e3f4d99' };
    notifications.unshift({ ...late, createdAt: new Date(NOW + 60_000).toISOString() });
    const data = ok(await zamu(['inbox', 'read', '--all', '--json']), 'inbox.read');
    expect(data.marked).toBe(6);
    expect(data.ids).not.toContain(late.id);
    const [call] = inboxCalls();
    expect(call).toMatchObject({ method: 'POST', path: '/inbox/read-all' });
    expect(call?.body).toEqual({ before: new Date(NOW).toISOString() });

    // The late one stays unread until a run that starts after it.
    (notifications[0] as Notification).createdAt = new Date(NOW - 60_000).toISOString();
    const human = await zamu(['inbox', 'read', '--all']);
    expect(human.stdout).toBe('Marked 1 notification read.\n');
    expect((await zamu(['inbox', 'read', '--all'])).stdout).toBe(
      'Nothing to mark: every notification is read.\n',
    );
  });

  it('needs ids or --all, not both, and checks ids before calling the server', async () => {
    const none = await zamu(['inbox', 'read']);
    expect(none.code).toBe(1);
    expect(none.stderr).toBe(
      'zamu: Name the notifications to mark read, or pass --all.\n  zamu inbox lists them with their ids.\n',
    );
    failed(await zamu(['inbox', 'read', notificationIds.mention, '--all', '--json']), 1, 'BAD_REQUEST');
    failed(await zamu(['inbox', 'read', 'not-an-id', '--json']), 1, 'BAD_REQUEST');
    expect(requests).toEqual([]);
  });

  it('sends more than 200 ids in several requests', async () => {
    const ids = Array.from(
      { length: 201 },
      (_, i) => `0190a1b2-c3d4-7e5f-8a9b-${String(i).padStart(12, '0')}`,
    );
    const data = ok(await zamu(['inbox', 'read', ...ids, notificationIds.due, '--json']), 'inbox.read');
    expect(data).toEqual({ marked: 1, ids: [notificationIds.due] });
    expect(inboxCalls().map((one) => (one.body?.ids as string[] | undefined)?.length)).toEqual([200, 2]);
  });
});

describe('zamu open', () => {
  it('opens the https address in the browser without the desktop app', async () => {
    const data = ok(await zamu(['open', 'PAY-142', '--json']), 'open');
    expect(data).toEqual({ url: `${URL}/w/acme/p/PAY/PAY-142`, opened: 'browser' });
    expect(opened).toEqual([`${URL}/w/acme/p/PAY/PAY-142`]);
    // ZAMU_KEY with no stored login: the workspace slug comes from GET /me.
    expect(requests.map((one) => one.path)).toEqual(['/tasks/PAY-142', '/me']);
  });

  it('opens the zamu:// link when the marker file is there', async () => {
    await writeMarker(JSON.stringify({ version: '0.14.0', scheme: 'zamu' }));
    const result = await zamu(['open', 'pay-142']);
    expect(result.code, result.stderr).toBe(0);
    expect(opened).toEqual(['zamu://zamu.test/w/acme/p/PAY/PAY-142']);
    expect(result.stdout).toBe('Opened PAY-142 in the desktop app: zamu://zamu.test/w/acme/p/PAY/PAY-142\n');
  });

  it("finds the Flatpak's marker in its sandbox folder", async () => {
    await writeMarker(JSON.stringify({ version: '0.16.0', scheme: 'zamu' }), 'flatpak');
    expect(flatpakDesktopMarkerPath({ env: {}, homeDir: home })).toBe(
      join(home, '.var', 'app', 'io.reddevs.Zamu', '.local', 'state', 'zamu', 'desktop.json'),
    );
    const data = ok(await zamu(['open', 'PAY-142', '--json']), 'open');
    expect(data).toEqual({ url: 'zamu://zamu.test/w/acme/p/PAY/PAY-142', opened: 'app' });
  });

  it('--browser skips the app, and a broken marker means no app', async () => {
    await writeMarker(JSON.stringify({ version: '0.14.0', scheme: 'zamu' }));
    const browser = ok(await zamu(['open', 'PAY-142', '--browser', '--json']), 'open');
    expect(browser).toEqual({ url: `${URL}/w/acme/p/PAY/PAY-142`, opened: 'browser' });

    await writeMarker('{"version": 1');
    const human = await zamu(['open', 'PAY-142']);
    expect(human.stdout).toBe(`Opened PAY-142 in the browser: ${URL}/w/acme/p/PAY/PAY-142\n`);
    // Only --browser asks for the browser: its address tells the web app not to hand it to the desktop app.
    expect(opened).toEqual([`${URL}/w/acme/p/PAY/PAY-142?open=browser`, `${URL}/w/acme/p/PAY/PAY-142`]);
  });

  it('--print prints the https address and opens nothing', async () => {
    await writeMarker(JSON.stringify({ version: '0.14.0', scheme: 'zamu' }));
    const result = await zamu(['open', 'PAY-142', '--print']);
    expect(result.code, result.stderr).toBe(0);
    expect(result.stdout).toBe(`${URL}/w/acme/p/PAY/PAY-142\n`);
    expect(ok(await zamu(['open', 'PAY-142', '--print', '--json']), 'open').opened).toBe('printed');
    expect(opened).toEqual([]);
    failed(await zamu(['open', 'PAY-142', '--print', '--browser', '--json']), 1, 'BAD_REQUEST');
  });

  it('uses the project of the task, whatever the folder project', async () => {
    const data = ok(await zamu(['open', 'WEB-7', '--json'], { env: { ZAMU_PROJECT: 'PAY' } }), 'open');
    expect(data.url).toBe(`${URL}/w/acme/p/WEB/WEB-7`);
  });

  it('builds the address from the stored login: its server and workspace slug, no GET /me', async () => {
    const server = 'https://projects.northwind.test';
    await storeLogin(server, 'northwind');
    const data = ok(
      await zamu(['open', 'PAY-142', '--json'], { env: { ZAMU_KEY: undefined, ZAMU_URL: undefined } }),
      'open',
    );
    expect(data).toEqual({ url: `${server}/w/northwind/p/PAY/PAY-142`, opened: 'browser' });
    expect(requests.map((one) => [one.path, one.workspace])).toEqual([['/tasks/PAY-142', 'northwind']]);

    await writeMarker(JSON.stringify({ version: '0.14.0', scheme: 'zamu' }));
    const app = ok(
      await zamu(['open', 'PAY-142', '--json'], { env: { ZAMU_KEY: undefined, ZAMU_URL: undefined } }),
      'open',
    );
    expect(app.url).toBe('zamu://projects.northwind.test/w/northwind/p/PAY/PAY-142');
  });

  it('exits 3 for an unknown key and opens nothing', async () => {
    failed(await zamu(['open', 'PAY-999', '--json']), 3, 'NOT_FOUND');
    expect(opened).toEqual([]);
  });

  it('reports an opener that fails, with the --print hint', async () => {
    openFails = true;
    const result = await zamu(['open', 'PAY-142']);
    expect(result.code).toBe(1);
    expect(result.stderr).toBe(
      `zamu: Could not open ${URL}/w/acme/p/PAY/PAY-142: spawn xdg-open ENOENT\n` +
        '  zamu open KEY --print prints the address to open yourself.\n',
    );
  });

  it('runs the platform opener without a shell, the address quoted for cmd on Windows', () => {
    const url = 'https://projects.northwind.test/w/acme/p/PAY/PAY-142?n=1&comment=2';
    expect(openCommand(url, 'darwin')).toEqual({ file: 'open', args: [url], verbatim: false });
    expect(openCommand(url, 'linux')).toEqual({ file: 'xdg-open', args: [url], verbatim: false });
    expect(openCommand(url, 'win32')).toEqual({
      file: 'cmd',
      args: ['/d', '/c', 'start', '""', `"${url}"`],
      verbatim: true,
    });
  });
});

describe('zamu instructions (M9)', () => {
  it('tells agents to check the Inbox while working, and lists the commands', () => {
    expect(INSTRUCTIONS.working).toContain('Check zamu inbox when you start and after each step');
    expect(INSTRUCTIONS.working).toContain('Mark what you handled read: zamu inbox read ID');
    expect(INSTRUCTIONS.overview).toContain('zamu inbox read ID marks one read');
    expect(INSTRUCTIONS.overview).toContain('zamu open KEY');
  });

  it('lists inbox and open in the help', async () => {
    const help = await zamu(['--help']);
    expect(help.stdout).toMatch(/\n {2}inbox /);
    expect(help.stdout).toMatch(/\n {2}open /);
    expect(help.stdout).toContain('Inbox: zamu inbox lists your unread notifications');
  });
});
