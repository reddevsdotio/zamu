// Usage analytics from the API, `zamu` and the browser (USAGE_ANALYTICS=on, set in stack.ts). An agent's calls with an API key show up
// in `GET /api/v1/usage/events` with their procedure, status and duration, from a script and from `zamu`; a
// refused one carries its problem code; and no event holds a title or a search text. The owner's key for the
// whole workspace reads the export, while a member's key and the agent's key for one project get 403. A task
// the agent moves through two statuses comes back from `GET /api/v1/usage/lifecycle` with its intervals.
//
// The CLI part: `zamu` stores a report of each command and sends it with the next one. Three commands (one that
// works, a refused one, an unknown one) reach the export with their exit codes and without a flag's value, and
// `zamu usage` reads them back with the key of an agent that acts for the owner.
//
// The browser part: the owner opens Home, the project, a task in the peek and the task's page, and uses a tab,
// the List / Board switch, the search and G then H. Each is in the export with its route pattern, the API calls
// say which page made them, and no event holds a title, the search text or an address. The browser sends its
// events every 10 seconds and when a page goes away, in requests Playwright doesn't always see, so the test
// leaves the last page and reads the export.
//
// The server writes events every 2 seconds, so the checks poll the export. The other specs' calls are in the
// same export: the API and CLI parts look only at events about this spec's project, or from its own machine
// name, since it was created.
import { type Browser, type BrowserContext, expect, type Page, test } from '@playwright/test';
import { type CliResult, createCli, parseJson } from './cli';
import { addAgent, api, settle, signInAsAdmin, w, workspaceHomeURL } from './session';
import { baseURL } from './stack';

const project = { name: 'Card disputes', key: 'DSP' };
/** DSP-1 to DSP-3. */
const tasks = {
  read: { key: 'DSP-1', title: 'Import the chargeback letters' },
  refused: { key: 'DSP-2', title: 'Answer the scheme within ten days' },
  moved: { key: 'DSP-3', title: 'Refund the duplicate terminal charge' },
} as const;
const agentName = 'dispute-agent';
/** A member of the workspace who is neither owner nor admin. */
const nia = { name: 'Nia Novak', email: 'nia@example.com', password: 'nia-password-1234' };
/** What the scripted calls say about themselves in x-zamu-machine and x-zamu-branch. */
const source = { 'x-zamu-machine': 'e2e-runner', 'x-zamu-branch': 'feat/disputes' };
const searchText = 'heliotrope';
/** An agent of the owner with a key for the whole workspace, so it may read usage. */
const readerName = 'usage-reader';
/** ZAMU_MACHINE of the commands whose reports the spec looks for. */
const reportMachine = 'e2e-reports';

/** The parts of an event (GET /api/v1/usage/events) the spec reads. */
interface UsageEvent {
  id: string;
  kind: string;
  name: string;
  actorId: string | null;
  onBehalfOfId: string | null;
  client: string;
  clientVersion: string | null;
  route: string | null;
  project: string | null;
  task: string | null;
  status: number | null;
  code: string | null;
  durationMs: number | null;
  machine: string | null;
  branch: string | null;
  props: {
    visibleMs?: number;
    value?: string | null;
    transport?: string;
    method?: string | null;
    flags?: string[];
    unknown?: string | null;
    attempts?: number;
    queued?: boolean;
    timedOut?: boolean;
  };
}
interface Lifecycle {
  items: {
    key: string;
    status: string;
    outcome: string;
    intervals: {
      status: string;
      from: string;
      to: string | null;
      by: string;
      usage?: { apiCalls: number; refusals: Record<string, number>; machines: string[]; branches: string[] };
    }[];
    msByStatus: Record<string, number>;
    reviewWaitMs: number | null;
    sentBack: number;
    stuck: boolean;
  }[];
}
interface Me {
  user: { id: string; responsible: { id: string } | null };
  usageAnalytics: boolean;
}

test.describe.configure({ mode: 'serial' });

let context: BrowserContext;
let page: Page;
let memberContext: BrowserContext | undefined;
const cli = createCli();
/** A folder of its own, so its report file holds only the commands of the report test. */
const reportingCli = createCli();
const readingCli = createCli();
const memberCli = createCli();
/** The project's creation time by the server's clock, where this spec's window starts. */
let since = '';
const keys = { owner: '', member: '', agent: '' };

/** A request with an API key and no cookies, the way a script sends it. */
function send(
  method: 'GET' | 'PATCH',
  path: string,
  { key, body, headers = {} }: { key?: string; body?: unknown; headers?: Record<string, string> },
): Promise<Response> {
  return fetch(`${baseURL}/api/v1${path}`, {
    method,
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...headers,
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  });
}

/** The JSON answer of a request that worked. */
async function read<T>(path: string, key: string): Promise<T> {
  const response = await send('GET', path, { key });
  const text = await response.text();
  expect(response.status, `GET ${path}: ${text}`).toBe(200);
  return JSON.parse(text) as T;
}

/** The events of one kind, or of all four, since the project was created: every page of the export. */
async function exportedKind(kind?: 'api' | 'cli'): Promise<UsageEvent[]> {
  const found: UsageEvent[] = [];
  let cursor: string | null = null;
  do {
    const query = new URLSearchParams({
      ...(kind ? { kind } : {}),
      since,
      limit: '1000',
      ...(cursor ? { cursor } : {}),
    });
    const answer: { items: UsageEvent[]; nextCursor: string | null } = await read(
      `/usage/events?${query}`,
      keys.owner,
    );
    found.push(...answer.items);
    cursor = answer.nextCursor;
  } while (cursor);
  return found;
}

/** The API calls about this spec's project so far. */
async function exported(): Promise<UsageEvent[]> {
  return (await exportedKind('api')).filter((event) => event.project === project.key);
}

/** The reports of the commands `reportingCli` ran, oldest first. */
async function reported(): Promise<UsageEvent[]> {
  return (await exportedKind('cli')).filter((event) => event.machine === reportMachine);
}

/** Waits until the export holds an event that matches, and returns it. */
async function recorded(what: string, matches: (event: UsageEvent) => boolean): Promise<UsageEvent> {
  let event: UsageEvent | undefined;
  await expect
    .poll(
      async () => {
        event = (await exported()).find(matches);
        return event !== undefined;
      },
      { message: `${what} reaches the export`, timeout: 15_000 },
    )
    .toBe(true);
  return event as UsageEvent;
}

/** Creates a key for the whole workspace in Settings > Your API keys, as the person signed in on `target`. */
async function createOwnKey(target: Page, name: string): Promise<string> {
  await target.goto(w('/settings/my-keys'));
  await settle(target);
  await target.getByRole('button', { name: 'New key' }).first().click();
  const dialog = target.getByRole('dialog', { name: 'New key' });
  await dialog.getByLabel('Name').fill(name);
  await dialog.getByRole('button', { name: 'Create key' }).click();
  const reveal = target.getByRole('alertdialog');
  await expect(reveal).toContainText('Scope: whole workspace');
  await reveal.getByRole('button', { name: 'Copy API key' }).click();
  const key = await target.evaluate(() => navigator.clipboard.readText());
  expect(key).toMatch(/^zamu_live_\S{20,}$/);
  await reveal.getByRole('button', { name: 'I copied the key' }).click();
  return key;
}

/** Invites Nia as a member and joins as her in a context of its own. */
async function joinAsMember(browser: Browser): Promise<Page> {
  await page.goto(w('/settings/members'));
  await settle(page);
  await page.getByRole('button', { name: 'Invite person' }).click();
  const dialog = page.getByRole('dialog', { name: 'Invite person' });
  await dialog.getByLabel('Email').fill(nia.email);
  await dialog.getByRole('button', { name: 'Create invitation link' }).click();
  const shown = page.getByRole('dialog', { name: 'Invitation link' });
  const link = shown.locator('code, pre').filter({ hasText: '/invite/' }).first();
  await expect(link).toBeVisible();
  const href = (await link.textContent())?.trim() ?? '';

  memberContext = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  const guest = await memberContext.newPage();
  await guest.goto(href);
  await settle(guest);
  await guest.getByLabel('Your name').fill(nia.name);
  await guest.getByLabel('Password').fill(nia.password);
  await guest.getByRole('button', { name: 'Join workspace' }).click();
  await expect(guest).toHaveURL(workspaceHomeURL(), { timeout: 15_000 });
  return guest;
}

test.beforeAll(async ({ browser }) => {
  context = await browser.newContext({ permissions: ['clipboard-read', 'clipboard-write'] });
  page = await context.newPage();
});

// biome-ignore lint/correctness/noEmptyPattern: Playwright requires an object pattern as the first argument.
test.afterEach(async ({}, testInfo) => {
  if (testInfo.status !== testInfo.expectedStatus && page) {
    await testInfo.attach('page at failure', { body: await page.screenshot(), contentType: 'image/png' });
  }
});

test.afterAll(async () => {
  await memberContext?.close();
  await context?.close();
  for (const one of [cli, reportingCli, readingCli, memberCli]) one.dispose();
});

test('an owner, a member and an agent get their keys; the server says it records usage', async ({
  browser,
}) => {
  await signInAsAdmin(page);
  const created = await api<{ createdAt: string }>(page.request, 'POST', '/projects', project);
  since = new Date(created.createdAt).toISOString();
  await api(page.request, 'POST', '/tasks', { project: project.key, title: tasks.read.title });
  await api(page.request, 'POST', '/tasks', {
    project: project.key,
    title: tasks.refused.title,
    criteria: ['The scheme confirms the answer'],
  });
  await api(page.request, 'POST', '/tasks', { project: project.key, title: tasks.moved.title });

  keys.agent = await addAgent(page, agentName, [project.key]);
  keys.owner = await createOwnKey(page, 'usage-export');
  keys.member = await createOwnKey(await joinAsMember(browser), 'nia-script');

  const answer = await send('GET', '/me', { key: keys.agent });
  expect(answer.headers.get('x-zamu-usage')).toBe('on');
  expect(((await answer.json()) as Me).usageAnalytics).toBe(true);
});

test('a REST call with an API key becomes an event with its procedure, status and duration', async () => {
  const me = await read<Me>('/me', keys.agent);
  const answer = await send('GET', `/tasks/${tasks.read.key}`, { key: keys.agent, headers: source });
  expect(answer.status).toBe(200);

  const event = await recorded(
    'the read',
    ({ name, task, client }) => name === 'tasks.get' && task === tasks.read.key && client === 'other',
  );
  expect(event).toMatchObject({
    kind: 'api',
    actorId: me.user.id,
    onBehalfOfId: me.user.responsible?.id,
    clientVersion: null,
    status: 200,
    code: null,
    machine: 'e2e-runner',
    branch: 'feat/disputes',
    props: { transport: 'rest', method: 'GET' },
  });
  expect(event.durationMs).toBeGreaterThanOrEqual(0);
  expect(event.durationMs).toBeLessThan(30_000);
});

test('a call by zamu is told apart by its client and version', async () => {
  const shown = cli.run(['tasks', 'show', tasks.read.key], { ZAMU_URL: baseURL, ZAMU_KEY: keys.agent });
  expect(shown.code, shown.stdout + shown.stderr).toBe(0);
  const event = await recorded(
    'the call by zamu',
    ({ name, task, client }) => name === 'tasks.get' && task === tasks.read.key && client === 'cli',
  );
  expect(event.clientVersion).toMatch(/^\d+\.\d+\.\d+/);
  expect(event.status).toBe(200);
});

test('a refused call carries its problem code, in the export and in the summary', async () => {
  const refused = await send('PATCH', `/tasks/${tasks.refused.key}`, {
    key: keys.agent,
    body: { status: 'in_review' },
  });
  expect(refused.status).toBe(409);
  expect(((await refused.json()) as { code: string }).code).toBe('OPEN_ITEMS');

  const event = await recorded(
    'the refusal',
    ({ name, task }) => name === 'tasks.update' && task === tasks.refused.key,
  );
  expect(event).toMatchObject({
    status: 409,
    code: 'OPEN_ITEMS',
    props: { transport: 'rest', method: 'PATCH' },
  });

  const summary = await read<{ procedures: { refusals: { code: string; procedure: string }[] } }>(
    `/usage/summary?since=${since}`,
    keys.owner,
  );
  expect(summary.procedures.refusals).toContainEqual(
    expect.objectContaining({ code: 'OPEN_ITEMS', procedure: 'tasks.update' }),
  );
});

test('no event holds a title or what was searched for', async () => {
  const search = await send('GET', `/tasks?project=${project.key}&text=${searchText}`, {
    key: keys.agent,
    headers: source,
  });
  expect(search.status).toBe(200);
  await recorded('the search', ({ name, machine }) => name === 'tasks.list' && machine === 'e2e-runner');

  const everything = JSON.stringify(await exported());
  for (const text of [searchText, project.name, ...Object.values(tasks).map((task) => task.title)]) {
    expect(everything).not.toContain(text);
  }
});

test("a member's key and a key for one project can't read usage", async () => {
  for (const key of [keys.member, keys.agent]) {
    for (const path of ['/usage/events', '/usage/summary', '/usage/lifecycle']) {
      const refused = await send('GET', path, { key });
      expect(refused.status, path).toBe(403);
      expect(((await refused.json()) as { code: string }).code).toBe('FORBIDDEN');
    }
  }
  expect((await send('GET', '/usage/events', {})).status).toBe(401);
});

test('the life cycle of a task moved through two statuses has its intervals', async () => {
  for (const status of ['in_progress', 'in_review']) {
    const moved = await send('PATCH', `/tasks/${tasks.moved.key}`, {
      key: keys.agent,
      body: { status },
      headers: source,
    });
    expect(moved.status, status).toBe(200);
    // A call while the task is in that status: the In progress interval counts it.
    await send('GET', `/tasks/${tasks.moved.key}`, { key: keys.agent, headers: source });
  }
  await recorded('the read', ({ name, task }) => name === 'tasks.get' && task === tasks.moved.key);

  const { items } = await read<Lifecycle>(`/usage/lifecycle?project=${project.key}`, keys.owner);
  expect(items.map((item) => item.key)).toEqual(Object.values(tasks).map((task) => task.key));
  const life = items.find((item) => item.key === tasks.moved.key);
  expect(life).toMatchObject({
    status: 'in_review',
    outcome: 'open',
    reviewWaitMs: null,
    sentBack: 0,
    stuck: false,
    intervals: [
      { status: 'todo', by: 'person' },
      { status: 'in_progress', by: 'agent' },
      { status: 'in_review', by: 'agent', to: null },
    ],
  });
  const [todo, inProgress, inReview] = life?.intervals ?? [];
  // Each interval starts where the one before it ends, and only finished ones count.
  expect(inProgress?.from).toBe(todo?.to);
  expect(inReview?.from).toBe(inProgress?.to);
  expect(life?.msByStatus).toEqual({
    todo: Date.parse(todo?.to ?? '') - Date.parse(todo?.from ?? ''),
    in_progress: Date.parse(inProgress?.to ?? '') - Date.parse(inProgress?.from ?? ''),
  });
  // What the agent did while the task was In progress.
  expect(inProgress?.usage).toMatchObject({ machines: ['e2e-runner'], branches: ['feat/disputes'] });
  expect(inProgress?.usage?.apiCalls).toBeGreaterThanOrEqual(1);
  expect(inReview?.usage).toBeUndefined();
});

test('the reports of zamu commands reach the export, without the value of a flag', async () => {
  const typed = { description: 'Cobalt reply to the scheme', argument: 'Vermilion letter', search: 'ochre' };
  const run = (args: string[]): CliResult =>
    reportingCli.run(args, { ZAMU_URL: baseURL, ZAMU_KEY: keys.agent, ZAMU_MACHINE: reportMachine });

  const shown = run(['tasks', 'show', tasks.read.key, '--section', 'criteria']);
  expect(shown.code, shown.stdout + shown.stderr).toBe(0);
  const refused = run([
    ...['tasks', 'update', tasks.refused.key, '--status', 'in_review'],
    ...['--description', typed.description],
  ]);
  expect(refused.code, refused.stdout + refused.stderr).toBe(1);
  expect(run(['tasks', 'frobnicate', typed.argument]).code).toBe(1);
  // The next command that reaches the server sends what is stored. Its own report waits for the one after it.
  const listed = run(['tasks', 'list', '--project', project.key, '--search', typed.search]);
  expect(listed.code, listed.stdout + listed.stderr).toBe(0);

  await expect
    .poll(async () => (await reported()).map((event) => event.name), {
      message: 'the three reports reach the export',
      timeout: 15_000,
    })
    .toEqual(['tasks show', 'tasks update', 'tasks']);
  const events = await reported();
  const me = await read<Me>('/me', keys.agent);
  const props = { unknown: null, attempts: 1, queued: false, timedOut: false };
  expect(events).toMatchObject([
    { task: tasks.read.key, status: 0, code: null, props: { ...props, flags: ['--section'] } },
    {
      task: tasks.refused.key,
      status: 1,
      code: 'OPEN_ITEMS',
      props: { ...props, flags: ['--status', '--description'] },
    },
    // It sent no request.
    {
      task: null,
      status: 1,
      code: 'UNKNOWN_COMMAND',
      props: { ...props, flags: [], unknown: 'frobnicate', attempts: 0 },
    },
  ]);
  for (const event of events) {
    expect(event).toMatchObject({
      kind: 'cli',
      client: 'cli',
      actorId: me.user.id,
      onBehalfOfId: me.user.responsible?.id,
    });
    expect(event.clientVersion).toMatch(/^\d+\.\d+\.\d+/);
    expect(event.durationMs).toBeGreaterThan(0);
    expect(event.durationMs).toBeLessThan(30_000);
  }

  const everything = JSON.stringify([...(await exported()), ...(await exportedKind('cli'))]);
  for (const text of [...Object.values(typed), 'in_review', project.name]) {
    expect(everything).not.toContain(text);
  }
});

test("zamu usage prints for an admin's agent and exits 4 for a member's key", async () => {
  const reader = { ZAMU_URL: baseURL, ZAMU_KEY: await addAgent(page, readerName, 'all') };
  const run = (args: string[]): CliResult => {
    const result = readingCli.run(['usage', ...args], reader);
    expect(result.code, args.join(' ') + result.stdout + result.stderr).toBe(0);
    return result;
  };
  const window = ['--kind', 'cli', '--since', since];
  const ids = (await reported()).map((event) => event.id);

  const counted = parseJson<{ items: { kind: string; count: number }[]; total: number }>(
    run(['events', ...window, '--json']),
    'zamu.v1.usage.events',
  );
  expect(counted.total).toBeGreaterThanOrEqual(ids.length);
  expect(counted.items.every((item) => item.kind === 'cli')).toBe(true);

  // The output the archive recipe in docs/usage.md stores: one event per line.
  const lines = run(['events', ...window, '--ndjson'])
    .stdout.trimEnd()
    .split('\n');
  expect(lines.map((line) => (JSON.parse(line) as UsageEvent).id)).toEqual(expect.arrayContaining(ids));

  const lifecycle = parseJson<Lifecycle>(
    run(['lifecycle', '--project', project.key, '--json']),
    'zamu.v1.usage.lifecycle',
  );
  expect(lifecycle.items.map((item) => item.key)).toEqual(Object.values(tasks).map((task) => task.key));

  const summary = run(['summary', '--since', since]).stdout;
  expect(summary).toContain('zamu commands');
  expect(summary).toContain('frobnicate');

  for (const command of ['events', 'lifecycle', 'summary']) {
    const refused = memberCli.run(['usage', command], { ZAMU_URL: baseURL, ZAMU_KEY: keys.member });
    expect(refused.code, command).toBe(4);
    expect(refused.stdout, command).toBe('');
    expect(refused.stderr, command).toContain('Owners, admins and agents that act for one can read usage');
  }
});

test('a browser session becomes views, interface events and calls that name their page', async () => {
  const typed = 'periwinkle';
  const routes = {
    home: '/w/$workspace/',
    list: '/w/$workspace/p/$projectKey/',
    task: '/w/$workspace/p/$projectKey/$taskKey',
  };
  const before = new Set((await exportedKind()).map((event) => event.id));

  await page.goto(w('/'));
  await settle(page);
  await page.getByRole('tab', { name: /^Everyone/ }).click();
  await expect(page).toHaveURL(/tab=everyone/);

  await page.getByRole('navigation', { name: 'Main' }).getByRole('link', { name: project.name }).click();
  const grid = page.getByRole('treegrid', { name: `Tasks in ${project.name}` });
  await expect(grid).toBeVisible();
  await settle(page);
  const view = page.getByRole('radiogroup', { name: 'View' });
  await view.getByRole('radio', { name: 'Board' }).click();
  await expect(page.locator(`[data-card-key="${tasks.read.key}"]`)).toBeVisible();
  await view.getByRole('radio', { name: 'List' }).click();
  const row = grid.locator(`[role="row"][data-task-key="${tasks.read.key}"]`);
  await expect(row).toBeVisible();

  const search = page.getByRole('searchbox', { name: 'Search tasks' });
  await search.fill(typed);
  await expect(page).toHaveURL(new RegExp(`q=${typed}`));
  await expect(row).toHaveCount(0);
  await search.fill('');
  await expect(row).toBeVisible();

  await row.focus();
  await page.keyboard.press('Space');
  const peek = page.getByRole('region', { name: `Peek: ${tasks.read.key}` });
  await expect(peek).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(peek).toBeHidden();
  await row.focus();
  await page.keyboard.press('Enter');
  await expect(page).toHaveURL(new RegExp(`/${tasks.read.key}$`));
  await settle(page);

  await page.keyboard.press('g');
  await page.keyboard.press('h');
  await expect(page).toHaveURL(workspaceHomeURL());
  await settle(page);

  // Leaving Home sends what is left. Settings tells members that the server records usage.
  await page.goto(w('/settings/appearance'));
  await expect(
    page.getByText('This server records which screens, shortcuts and commands are used. It never records'),
  ).toBeVisible();
  await expect(page.getByRole('link', { name: 'What is recorded' })).toHaveAttribute(
    'href',
    /\/docs\/usage\.md$/,
  );

  const me = await read<Me>('/me', keys.owner);
  let events: UsageEvent[] = [];
  const names = (kind: string) =>
    events
      .filter((event) => event.kind === kind)
      .map(({ name, route, task, props }) =>
        [name, props.value, route, task].filter((part) => part != null).join(' · '),
      );
  await expect
    .poll(
      async () => {
        events = (await exportedKind()).filter(
          ({ id, actorId, client }) => !before.has(id) && actorId === me.user.id && client === 'browser',
        );
        return names('view').filter((name) => name === routes.home).length;
      },
      { message: 'both visits of Home reach the export', timeout: 20_000 },
    )
    .toBe(2);

  expect(names('view')).toEqual(
    expect.arrayContaining([routes.home, routes.list, `${routes.task} · ${tasks.read.key}`]),
  );
  for (const visit of events.filter((event) => event.kind === 'view' && event.name !== routes.home)) {
    expect.soft(visit.project, visit.name).toBe(visit.name.includes('$projectKey') ? project.key : null);
  }
  // Every page was on screen until its data came, so each has a load time within its visible time.
  for (const route of Object.values(routes)) {
    const visit = events.find((event) => event.kind === 'view' && event.name === route);
    expect(visit?.durationMs, route).toBeGreaterThan(0);
    expect(visit?.props.visibleMs, route).toBeGreaterThanOrEqual(visit?.durationMs ?? 0);
  }

  // The parts of a page, on the page they were used on. The peek is not a page.
  expect(names('ui')).toEqual(
    expect.arrayContaining([
      `home.tab · everyone · ${routes.home}`,
      `sidebar.link · project · ${routes.home}`,
      `tasks.view · board · ${routes.list}`,
      `tasks.view · list · ${routes.list}`,
      `tasks.search · ${routes.list}`,
      `task.open · peek · ${routes.list}`,
      `task.open · page · ${routes.list}`,
      `shortcut · G H · ${routes.task} · ${tasks.read.key}`,
    ]),
  );

  // The browser's calls name the page that made them.
  const calls = events.filter((event) => event.kind === 'api' && event.props.transport === 'rpc');
  expect(calls).toContainEqual(expect.objectContaining({ name: 'home.get', route: routes.home }));
  expect(calls).toContainEqual(
    expect.objectContaining({ name: 'tasks.list', route: routes.list, project: project.key, status: 200 }),
  );
  // The peek on the list loads the task's timeline too, and the task page then has it already. So the
  // call comes from one page or the other, and names the one it came from.
  const timelines = calls.filter((call) => call.name === 'tasks.timeline' && call.task === tasks.read.key);
  expect(timelines.length).toBeGreaterThan(0);
  for (const call of timelines) expect([routes.list, routes.task]).toContain(call.route);

  const everything = JSON.stringify(await exportedKind());
  const titles = Object.values(tasks).map((task) => task.title);
  for (const text of [typed, project.name, ...titles, 'http', w('/'), `/p/${project.key}`]) {
    expect(everything).not.toContain(text);
  }
});
