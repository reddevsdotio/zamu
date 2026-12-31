// Browser capture end to end, short of the network: a router with a few of the app's addresses, the real
// <UsageCapture>, and what reaches fetch. Time is faked, performance.now() and the frames included.
import { QueryClient, QueryClientProvider, useQuery } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  redirect,
  useParams,
} from '@tanstack/react-router';
import { act, render } from '@testing-library/react';
import { MAX_BROWSER_USAGE_EVENTS, RecordUsageEventsInput } from '@zamu/contracts';
import { meFixture } from '@zamu/contracts/testing/fixtures';
import { afterEach, beforeEach, describe, expect, expectTypeOf, it, vi } from 'vitest';
import { installFakeDesktop, uninstallFakeDesktop } from '~/features/desktop/fake-bridge';
import { workspaceApi } from '~/lib/orpc';
import { TEST_WORKSPACE, testWorkspace } from '~/lib/testing';
import { WorkspaceProvider } from '~/lib/workspace';
import { track, trackKnown, UsageCapture } from '.';
import { forgetWorkspace, usageHeaders } from './track';
import { MAX_QUEUED_USAGE_EVENTS, USAGE_EVENTS_URL, USAGE_SEND_INTERVAL_MS } from './tracker';

// lib/orpc.ts as the browser gets it: the build leaves out its server half.
vi.mock('~/server/api', () => ({}));
vi.mock('@tanstack/react-start', async (original) => ({
  ...(await original<typeof import('@tanstack/react-start')>()),
  createIsomorphicFn: () => ({ server: () => ({ client: (build: unknown) => build }) }),
}));

const TASK_ROUTE = '/w/$workspace/p/$projectKey/$taskKey';
const START = new Date('2026-12-30T10:00:00.000Z');

const fetchMock = vi.fn<typeof fetch>();
let visibility: DocumentVisibilityState = 'visible';

beforeEach(() => {
  vi.useFakeTimers({ now: START });
  visibility = 'visible';
  vi.spyOn(document, 'visibilityState', 'get').mockImplementation(() => visibility);
  fetchMock.mockReset().mockImplementation(async () => new Response(null, { status: 204 }));
  vi.stubGlobal('fetch', fetchMock);
  // The router scrolls to the top of a new page; jsdom has no scrollTo.
  vi.stubGlobal('scrollTo', () => {});
});

afterEach(() => {
  uninstallFakeDesktop();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const pass = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

function setVisibility(state: DocumentVisibilityState) {
  visibility = state;
  document.dispatchEvent(new Event('visibilitychange'));
}

/** Every batch sent to /usage/events, checked by the contract the server checks it with. */
function batches() {
  return fetchMock.mock.calls
    .filter(([url]) => url === USAGE_EVENTS_URL)
    .map(([, init]) => ({
      init: init as RequestInit,
      headers: new Headers(init?.headers),
      events: RecordUsageEventsInput.parse(JSON.parse(String(init?.body))).events,
    }));
}
const events = () => batches().flatMap((batch) => batch.events);
const views = () => events().filter((event) => event.kind === 'view');

/** `taskMs`: how long the task page's query takes. */
async function open(path: string, { usageAnalytics = true, taskMs = 300 } = {}) {
  const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: 60_000 } } });
  const workspace = testWorkspace({ me: { get: async () => ({ ...meFixture, usageAnalytics }) } });
  const root = createRootRoute();
  const layout = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace',
    component: () => (
      <WorkspaceProvider workspace={workspace}>
        <UsageCapture />
        <Outlet />
      </WorkspaceProvider>
    ),
  });
  const page = (path: string) => createRoute({ getParentRoute: () => layout, path, component: () => path });
  const task = createRoute({
    getParentRoute: () => layout,
    path: '/p/$projectKey/$taskKey',
    component: function TaskScreen() {
      const { taskKey } = useParams({ strict: false });
      const { data } = useQuery({
        queryKey: ['task', taskKey],
        queryFn: () => new Promise((resolve) => setTimeout(resolve, taskMs, 'A secret title')),
      });
      return <h1>{String(data)}</h1>;
    },
  });
  const old = createRoute({
    getParentRoute: () => layout,
    path: '/old',
    beforeLoad: async () => {
      await new Promise((resolve) => setTimeout(resolve, 100));
      throw redirect({ to: '/w/$workspace/inbox', params: { workspace: 'acme' } });
    },
  });
  const signin = createRoute({ getParentRoute: () => root, path: '/signin', component: () => 'Sign in' });
  const router = createRouter({
    routeTree: root.addChildren([
      signin,
      layout.addChildren([page('/'), page('/inbox'), page('/p/$projectKey/'), task, old]),
    ]),
    history: createMemoryHistory({ initialEntries: [path] }),
    defaultPendingMinMs: 0,
  });
  const view = render(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
  );
  // The page loads, me answers and the tracker starts.
  await pass(100);
  const go = (href: string) => act(() => void router.navigate({ href }));
  return { ...view, router, go };
}

describe('views', () => {
  it('records one view per navigation, by route pattern, with the keys and never the address', async () => {
    const { go } = await open('/w/acme');
    go('/w/acme/p/PAY?q=payroll');
    await pass(1_000);
    go('/w/acme/p/PAY/PAY-142?comment=c1');
    await pass(2_000);
    go('/w/acme/inbox');
    await pass(USAGE_SEND_INTERVAL_MS);

    expect(views()).toMatchObject([
      { name: '/w/$workspace/', project: null, task: null },
      { name: '/w/$workspace/p/$projectKey/', project: 'PAY', task: null, visibleMs: 1_000 },
      { name: TASK_ROUTE, project: 'PAY', task: 'PAY-142', visibleMs: 2_000 },
    ]);
    const sent = fetchMock.mock.calls.map(([, init]) => String(init?.body)).join();
    for (const text of ['payroll', 'comment', '/w/acme', 'A secret title']) expect(sent).not.toContain(text);
  });

  it('counts a filter, a tab or an anchor on the same page as the same view', async () => {
    const { go } = await open('/w/acme/p/PAY');
    go('/w/acme/p/PAY?view=board');
    await pass(100);
    go('/w/acme/p/PAY?view=board#top');
    await pass(100);
    go('/w/acme/inbox');
    await pass(USAGE_SEND_INTERVAL_MS);
    expect(views()).toHaveLength(1);
  });

  it("measures the load until the screen's own query has answered and painted", async () => {
    const { go } = await open('/w/acme', { taskMs: 700 });
    go('/w/acme/p/PAY/PAY-142');
    await pass(5_000);
    go('/w/acme');
    await pass(USAGE_SEND_INTERVAL_MS);
    const { durationMs, at } = views()[1] ?? {};
    expect(durationMs).toBeGreaterThanOrEqual(700);
    expect(durationMs).toBeLessThan(800);
    expect(at).toBe(new Date(START.getTime() + 100).toISOString());
  });

  it('has no load time for a page left before its data came, or hidden while it loaded', async () => {
    const { go } = await open('/w/acme', { taskMs: 700 });
    go('/w/acme/p/PAY/PAY-1');
    await pass(200);
    go('/w/acme/p/PAY/PAY-2');
    await pass(200);
    setVisibility('hidden');
    await pass(5_000);
    setVisibility('visible');
    await pass(1_000);
    go('/w/acme');
    await pass(USAGE_SEND_INTERVAL_MS);
    expect(views().slice(1)).toMatchObject([
      { task: 'PAY-1', durationMs: null },
      { task: 'PAY-2', durationMs: null, visibleMs: 1_200 },
    ]);
  });

  it('counts visible time only while the tab is visible', async () => {
    const { go } = await open('/w/acme');
    go('/w/acme/inbox');
    await pass(1_000);
    setVisibility('hidden');
    await pass(60_000);
    setVisibility('visible');
    await pass(500);
    go('/w/acme');
    await pass(USAGE_SEND_INTERVAL_MS);
    expect(views()[1]).toMatchObject({ name: '/w/$workspace/inbox', visibleMs: 1_500 });
  });

  it('records where a redirect leads, timed from the click', async () => {
    const { go } = await open('/w/acme');
    go('/w/acme/old');
    await pass(1_000);
    go('/w/acme');
    await pass(USAGE_SEND_INTERVAL_MS);
    expect(views().map(({ name }) => name)).toEqual(['/w/$workspace/', '/w/$workspace/inbox']);
    expect(views()[1]?.durationMs).toBeGreaterThanOrEqual(100);
    expect(views()[1]?.visibleMs).toBe(1_000);
  });

  it('times the first page from the start of the document', async () => {
    vi.spyOn(performance, 'getEntriesByType').mockReturnValue([
      { name: `${window.location.origin}/w/acme/inbox` } as PerformanceEntry,
    ]);
    // Frames, timers and performance.now() start at 0 together with the document here.
    const { go } = await open('/w/acme/inbox');
    await pass(400);
    go('/w/acme');
    await pass(1_000);
    go('/w/acme/inbox');
    await pass(USAGE_SEND_INTERVAL_MS);
    const [first, second] = views();
    expect(first).toMatchObject({ name: '/w/$workspace/inbox', visibleMs: 500 });
    expect(first?.durationMs).toBeGreaterThan(0);
    expect(first?.durationMs).toBeLessThan(200);
    expect(second).toMatchObject({ name: '/w/$workspace/', visibleMs: 1_000 });
  });

  it('ends the last view when the page closes, and starts another when the browser brings it back', async () => {
    await open('/w/acme/inbox');
    window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: true }));
    expect(views()).toHaveLength(1);
    await pass(30_000);
    window.dispatchEvent(new PageTransitionEvent('pageshow', { persisted: true }));
    await pass(700);
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    expect(views()[1]).toMatchObject({ name: '/w/$workspace/inbox', durationMs: null, visibleMs: 700 });
  });
});

describe('track', () => {
  it('adds the page, the project and the task to an interface event', async () => {
    await open('/w/acme/p/PAY/PAY-142');
    track('task.section', 'plan');
    track('quickcreate.open');
    await pass(USAGE_SEND_INTERVAL_MS);
    const page = { route: TASK_ROUTE, project: 'PAY', task: 'PAY-142' };
    expect(events()).toMatchObject([
      { kind: 'ui', name: 'task.section', value: 'plan', ...page },
      { kind: 'ui', name: 'quickcreate.open', value: null, ...page },
    ]);
  });

  it('takes only the names and values of the list', async () => {
    expectTypeOf(track<'tasks.view'>).parameters.toEqualTypeOf<['tasks.view', 'list' | 'board']>();
    expectTypeOf(track<'tasks.search'>).parameters.toEqualTypeOf<['tasks.search']>();
    await open('/w/acme');
    trackKnown('tasks.view', 'my secret plan');
    trackKnown('tasks.search', 'my secret plan');
    trackKnown('tasks.view');
    trackKnown('tasks.view', 'board');
    await pass(USAGE_SEND_INTERVAL_MS);
    expect(events()).toMatchObject([{ name: 'tasks.view', value: 'board' }]);
  });
});

describe('sending', () => {
  it('sends what is queued every 10 seconds, and nothing when nothing is', async () => {
    await open('/w/acme');
    await pass(60_000);
    expect(batches()).toHaveLength(0);
    track('tasks.search');
    await pass(USAGE_SEND_INTERVAL_MS - 1);
    expect(batches()).toHaveLength(0);
    await pass(1);
    expect(batches()).toHaveLength(1);
    await pass(60_000);
    expect(batches()).toHaveLength(1);
  });

  it('sends at once when the page is hidden, with a request that outlives it', async () => {
    await open('/w/acme');
    track('tasks.search');
    setVisibility('hidden');
    const [batch] = batches();
    expect(batch?.init).toMatchObject({ method: 'POST', keepalive: true });
    expect(batch?.headers.get('x-zamu-workspace')).toBe('acme');
    expect(batch?.headers.get('x-zamu-client')).toBe('browser');
  });

  it('keeps the newest 200 events, in batches the server takes', async () => {
    await open('/w/acme');
    track('tasks.view', 'board');
    for (let sent = 0; sent < MAX_QUEUED_USAGE_EVENTS; sent += 1) track('tasks.search');
    setVisibility('hidden');
    expect(batches().map((batch) => batch.events.length)).toEqual([50, 50, 50, 50]);
    expect(MAX_BROWSER_USAGE_EVENTS).toBe(50);
    expect(events().every(({ name }) => name === 'tasks.search')).toBe(true);
  });

  it('drops a batch that fails, without an error', async () => {
    const consoleError = vi.spyOn(console, 'error');
    const { container } = await open('/w/acme/inbox');
    const before = container.innerHTML;
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    track('tasks.search');
    await pass(USAGE_SEND_INTERVAL_MS);
    fetchMock.mockResolvedValueOnce(new Response(null, { status: 500 }));
    track('tasks.view', 'list');
    await pass(USAGE_SEND_INTERVAL_MS);
    track('tasks.view', 'board');
    await pass(USAGE_SEND_INTERVAL_MS);
    expect(batches().map((batch) => batch.events.map((event) => event.kind === 'ui' && event.value))).toEqual(
      [[null], ['list'], ['board']],
    );
    expect(container.innerHTML).toBe(before);
    expect(consoleError).not.toHaveBeenCalled();
  });

  it('sends the rest and stops when the person leaves the workspace pages', async () => {
    const { go } = await open('/w/acme/inbox');
    go('/signin');
    await pass(100);
    expect(views()).toMatchObject([{ name: '/w/$workspace/inbox' }]);
    track('tasks.search');
    await pass(60_000);
    expect(batches()).toHaveLength(1);
  });

  it('sends nothing to a workspace the person has left or deleted', async () => {
    const { go } = await open('/w/acme/inbox');
    track('tasks.search');
    forgetWorkspace('acme');
    track('tasks.view', 'list');
    go('/signin');
    await pass(60_000);
    expect(batches()).toEqual([]);
  });
});

describe('API calls', () => {
  /** The headers of one call through the app's own client. */
  async function headersOfCall(): Promise<Headers> {
    fetchMock.mockClear();
    await workspaceApi(TEST_WORKSPACE.slug)
      .client.me.get()
      .catch(() => {});
    const [request, init] = fetchMock.mock.calls[0] ?? [];
    return new Headers(request instanceof Request ? request.headers : init?.headers);
  }

  it('carry the route pattern of the page and the client', async () => {
    const { go } = await open('/w/acme');
    expect((await headersOfCall()).get('x-zamu-route')).toBe('/w/$workspace/');
    go('/w/acme/p/PAY/PAY-142');
    const headers = await headersOfCall();
    expect(headers.get('x-zamu-route')).toBe(TASK_ROUTE);
    expect(headers.get('x-zamu-client')).toBe('browser');
    expect(headers.get('x-zamu-workspace')).toBe('acme');
  });

  it('name Zamu for desktop with its version', async () => {
    const desktop = installFakeDesktop();
    await open('/w/acme');
    expect((await headersOfCall()).get('x-zamu-client')).toBe('desktop/0.14.0');
    track('tasks.search');
    setVisibility('hidden');
    expect(batches()[0]?.headers.get('x-zamu-client')).toBe('desktop/0.14.0');
    // A header can't hold everything; a version that is not one must not break the call.
    desktop.bridge.version = 'näch\nste';
    expect((await headersOfCall()).get('x-zamu-client')).toBe('desktop');
  });

  it('carry neither while usage is off', async () => {
    await open('/w/acme', { usageAnalytics: false });
    const headers = await headersOfCall();
    expect(headers.get('x-zamu-workspace')).toBe('acme');
    expect(headers.has('x-zamu-route')).toBe(false);
    expect(headers.has('x-zamu-client')).toBe(false);
  });
});

describe('with usage off', () => {
  it('adds no listener and no timer, and sends nothing', async () => {
    const onDocument = vi.spyOn(document, 'addEventListener');
    const onWindow = vi.spyOn(window, 'addEventListener');
    const { go } = await open('/w/acme', { usageAnalytics: false });
    go('/w/acme/p/PAY/PAY-142');
    track('tasks.search');
    await pass(1_000);
    setVisibility('hidden');
    window.dispatchEvent(new PageTransitionEvent('pagehide'));
    await pass(60_000);
    expect(fetchMock).not.toHaveBeenCalled();
    expect(usageHeaders()).toEqual({});
    const added = [...onDocument.mock.calls, ...onWindow.mock.calls].map(([type]) => type);
    expect(added).not.toContain('pagehide');
    expect(added).not.toContain('pageshow');
  });
});
