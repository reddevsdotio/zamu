import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { clearCommentDrafts } from '~/features/comments/CommentComposer';
import { LANDING_HIT_MS, resetTimelinePreferences } from '~/features/comments/TaskTimeline';
import { installFakeDesktop, uninstallFakeDesktop } from '~/features/desktop/fake-bridge';
import { createFakeInbox, type FakeInbox, notification } from '~/features/inbox/fixtures';
import { resetPaletteForTests, useRegisteredCommands } from '~/features/palette/registry';
import { DesktopAppToast, setDesktopOpenDepsForTests } from '~/features/shell/desktop-app';
import { resetFieldToastForTests, TaskFieldToast } from '~/features/task-fields/toast';
import { testWorkspace } from '~/lib/testing';
import { WorkspaceProvider } from '~/lib/workspace';
import { UIProvider } from '~/ui';
import { createFakeApi, type FakeApi } from './fake-api';
import { parseTaskPageSearch } from './search';
import { TaskPage } from './TaskPage';

// The task view's M9 parts (frames 029–030, 035–040): opened from the Inbox with ?n= it marks that
// notification read once, shows "Back to Inbox" and Esc goes back there; ?comment= lands on the comment,
// rings it for three seconds and marks it "You were mentioned"; the more menu, ⇧O and the palette open
// the task in the desktop app, except inside the desktop app (M9 R2), where none of them shows.

configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 30_000 });

const state = vi.hoisted(() => ({ client: null as unknown }));

const workspace = (() => {
  const forward = (path: string[]): unknown =>
    new Proxy(() => {}, {
      get: (_target, key) => (typeof key === 'string' ? forward([...path, key]) : undefined),
      apply: (_target, _this, args) => {
        // biome-ignore lint/suspicious/noExplicitAny: walking the fake client by path
        const fn = path.reduce<any>((node, key) => node[key], state.client);
        return fn(...args);
      },
    });
  return testWorkspace(forward([]));
})();

const COMMENT = '70000000-0000-4000-8000-000000000002';

let fake: FakeApi;
let inbox: FakeInbox;
let opened: string[];
let focused: boolean;
let timers: (() => void)[];

function CommandsProbe() {
  const commands = useRegisteredCommands();
  return <output aria-label="commands">{commands.map((command) => command.title).join('|')}</output>;
}

function renderTask(url: string) {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, refetchInterval: false } },
  });
  const root = createRootRoute({
    component: () => (
      <UIProvider>
        <Outlet />
        <TaskFieldToast />
        <DesktopAppToast />
        <CommandsProbe />
      </UIProvider>
    ),
  });
  const list = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/p/$projectKey/',
    component: () => <p>list page</p>,
  });
  const inboxPage = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/inbox',
    component: () => <p>inbox page</p>,
  });
  const page = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/p/$projectKey/$taskKey',
    validateSearch: parseTaskPageSearch,
    component: function PageRoute() {
      const { projectKey, taskKey } = page.useParams();
      const { n, comment } = page.useSearch();
      return <TaskPage key={taskKey} projectKey={projectKey} taskKey={taskKey} n={n} comment={comment} />;
    },
  });
  const router = createRouter({
    routeTree: root.addChildren([list, inboxPage, page]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={workspace}>
        <RouterProvider router={router} />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { router };
}

beforeEach(() => {
  fake = createFakeApi();
  inbox = createFakeInbox([
    notification({
      kind: 'mention',
      commentId: COMMENT,
      task: { key: 'PAY-1', projectKey: 'PAY', title: 'x', status: 'todo', archived: false },
    }),
  ]);
  state.client = { ...fake.client, inbox: inbox.client };
  opened = [];
  focused = true;
  timers = [];
  setDesktopOpenDepsForTests({
    open: (link) => opened.push(link),
    hasFocus: () => focused,
    setTimeout: (run) => timers.push(run),
    target: new EventTarget() as unknown as Window,
  });
  Element.prototype.scrollIntoView = vi.fn();
  resetTimelinePreferences();
  resetFieldToastForTests();
  resetPaletteForTests();
  clearCommentDrafts();
  sessionStorage.clear();
});

afterEach(() => {
  setDesktopOpenDepsForTests(null);
  uninstallFakeDesktop();
  vi.useRealTimers();
});

const n = () => inbox.items[0]?.id as string;
const article = () => screen.getByRole('article', { name: 'Comment by Ana Ruiz' });

describe('opened from the Inbox', () => {
  it('marks the notification read once, shows Back to Inbox, and Esc goes back there', async () => {
    const { router } = renderTask(`/w/acme/p/PAY/PAY-1?n=${n()}`);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(inbox.calls.read).toEqual([[n()]]));
    expect(inbox.items[0]?.readAt).not.toBeNull();
    const chip = screen.getByRole('link', { name: /Back to Inbox/ });
    expect(chip).toHaveAttribute('href', '/w/acme/inbox');
    // Marked once, however often the page renders.
    await userEvent.setup().keyboard('{Escape}');
    expect(await screen.findByText('inbox page')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/w/acme/inbox');
    expect(inbox.calls.read).toHaveLength(1);
  });

  it('opened another way: no chip, nothing marked, Esc goes to the list', async () => {
    renderTask('/w/acme/p/PAY/PAY-1');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.queryByRole('link', { name: /Back to Inbox/ })).toBeNull();
    await userEvent.setup().keyboard('{Escape}');
    expect(await screen.findByText('list page')).toBeInTheDocument();
    expect(inbox.calls.read).toEqual([]);
  });

  it('lands on the comment: in view, ringed for three seconds, marked "You were mentioned"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true, toFake: ['setTimeout', 'clearTimeout'] });
    renderTask(`/w/acme/p/PAY/PAY-1?n=${n()}&comment=${COMMENT}`);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(article()).toHaveAttribute('data-landed', 'hit'));
    expect(Element.prototype.scrollIntoView).toHaveBeenCalledWith({ block: 'center' });
    expect(within(article()).getByText('You were mentioned')).toBeInTheDocument();
    act(() => vi.advanceTimersByTime(LANDING_HIT_MS));
    await waitFor(() => expect(article()).toHaveAttribute('data-landed', ''));
    expect(LANDING_HIT_MS).toBe(3_000);
    // Other comments carry no mark.
    expect(screen.getByRole('article', { name: 'Comment by claude-dev' })).not.toHaveAttribute('data-landed');
  });

  it('shows every entry when the comment is filtered out of the history', async () => {
    renderTask('/w/acme/p/PAY/PAY-1');
    await screen.findByRole('heading', { level: 1 });
    await userEvent.setup().click(await screen.findByRole('button', { name: 'Notes' }));
    cleanup();
    renderTask(`/w/acme/p/PAY/PAY-1?comment=${COMMENT}`);
    await screen.findByRole('heading', { level: 1 });
    await waitFor(() => expect(article()).toHaveAttribute('data-landed'));
    expect(screen.getByRole('button', { name: 'All', pressed: true })).toBeInTheDocument();
  });
});

describe('open in desktop app', () => {
  it('is in the more menu, with ⇧O and the download line', async () => {
    renderTask('/w/acme/p/PAY/PAY-1');
    await screen.findByRole('heading', { level: 1 });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('menu', { name: 'More' });
    expect(
      within(menu).getByRole('menuitem', { name: /Don't have the desktop app\? Download/ }),
    ).toHaveAttribute('href', 'https://github.com/reddevsdotio/zamu/releases');
    await user.click(within(menu).getByRole('menuitem', { name: /Open in desktop app/ }));
    expect(opened).toEqual([`zamu://${window.location.host}/w/acme/p/PAY/PAY-1`]);
    await user.keyboard('{Shift>}O{/Shift}');
    expect(opened).toHaveLength(2);
    // Two seconds later the page still has focus: nothing opened.
    act(() => {
      for (const run of timers) run();
    });
    expect(
      await screen.findByText(/Nothing opened\? The desktop app may not be installed\./),
    ).toBeInTheDocument();
  });

  it('is a palette command for the open task', async () => {
    renderTask('/w/acme/p/PAY/PAY-1');
    await screen.findByRole('heading', { level: 1 });
    expect(screen.getByRole('status', { name: 'commands' })).toHaveTextContent(
      'Open PAY-1 in the desktop app',
    );
  });
});

describe('inside the desktop app (M9 R2)', () => {
  it('leaves out Open in desktop app, the download line, ⇧O, the palette command and the toast', async () => {
    installFakeDesktop();
    renderTask('/w/acme/p/PAY/PAY-1');
    await screen.findByRole('heading', { level: 1 });
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: 'More' }));
    const menu = await screen.findByRole('menu', { name: 'More' });
    expect(within(menu).getByRole('menuitem', { name: /Copy key/ })).toBeInTheDocument();
    expect(within(menu).queryByRole('menuitem', { name: /Open in desktop app/ })).toBeNull();
    expect(within(menu).queryByRole('menuitem', { name: /Download/ })).toBeNull();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    await user.keyboard('{Shift>}O{/Shift}');
    expect(opened).toEqual([]);
    act(() => {
      for (const run of timers) run();
    });
    expect(screen.queryByText(/Nothing opened\?/)).toBeNull();
    expect(screen.getByRole('status', { name: 'commands' })).not.toHaveTextContent('in the desktop app');
  });
});
