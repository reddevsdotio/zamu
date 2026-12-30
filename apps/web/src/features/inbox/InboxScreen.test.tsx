import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, configure, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Notification } from '@zamu/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePeek, movePeek, type PeekRequest, usePeek } from '~/features/peek/store';
import { resetFieldToastForTests, TaskFieldToast } from '~/features/task-fields/toast';
import { createFakeApi } from '~/features/tasks/fake-api';
import { testWorkspace } from '~/lib/testing';
import { WorkspaceProvider } from '~/lib/workspace';
import { UIProvider } from '~/ui';
import { recordUsage } from '~/ui/usage.testing';
import { CLAUDE, createFakeInbox, type FakeInbox, notification, REVIEW_BOT, TOMAS } from './fixtures';
import { InboxScreen, resetInboxFocusForTests } from './InboxScreen';
import { inboxTabOf, parseInboxSearch } from './search';

// The Inbox (frames 009–028) against an in-memory /inbox inside a real router, so the tab goes through
// the URL and opening a row lands on the task route with its search. Only Date is faked: the clock is
// Nov 28, 2026, 9:45 in the test's time zone, so Today and Yesterday don't follow the real one.

configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 30_000 });

const state = vi.hoisted(() => ({ client: null as unknown, inbox: null as unknown }));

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

const NOW = new Date(2026, 10, 28, 9, 45);
const local = (day: number, hour: number, minute = 0) => new Date(2026, 10, day, hour, minute).toISOString();
const PAY_1 = {
  key: 'PAY-1',
  projectKey: 'PAY',
  title: 'Payout retries',
  status: 'in_progress' as const,
  archived: false,
};
const COMMENT = '70000000-0000-4000-8000-000000000002';

/** Frame 009's Unread: a mention, an agent finishing, a group of three, an assignment, two dates; and two read. */
function sampleItems(): Notification[] {
  return [
    notification({
      kind: 'mention',
      actor: TOMAS,
      task: PAY_1,
      createdAt: local(28, 9, 41),
      commentId: COMMENT,
      commentKind: 'comment',
      excerpt: '@Ana Ruiz can you check the backoff numbers before I merge?',
    }),
    notification({
      kind: 'agent_finished',
      actor: CLAUDE,
      onBehalfOf: { id: '00000000-0000-4000-8000-000000000001', name: 'Ana Ruiz', kind: 'person' },
      statusTo: 'in_review',
      createdAt: local(28, 9, 12),
      summaryFirstLine: 'Failed payouts now retry up to 8 times.',
    }),
    ...[50, 44, 41].map((minute, index) =>
      notification({
        kind: 'mention',
        actor: REVIEW_BOT,
        groupId: 'group-review-bot',
        createdAt: local(28, 8, minute),
        commentKind: index === 2 ? 'comment' : 'note',
        excerpt: `Note ${minute}: @Ana Ruiz the threshold`,
      }),
    ),
    notification({
      kind: 'assigned',
      createdAt: local(28, 8, 3),
      task: { ...PAY_1, key: 'PAY-2', title: 'Report' },
    }),
    notification({
      kind: 'check_again',
      actor: null,
      createdAt: local(28, 7),
      onDate: '2026-11-28',
      checkAgainReason: 'The bank issues the new certificate on Dec 1',
    }),
    notification({ kind: 'due', actor: null, createdAt: local(28, 7, 0), onDate: '2026-11-28' }),
    notification({
      kind: 'review',
      actor: null,
      createdAt: local(27, 16, 20),
      cause: 'https://github.com/northwind/payments/pull/482',
      statusTo: 'in_review',
      readAt: local(27, 17),
    }),
    notification({ kind: 'assigned', createdAt: local(20, 10), readAt: local(20, 11) }),
  ];
}

function setUp(items: Notification[] = sampleItems()): FakeInbox {
  const inbox = createFakeInbox(items);
  const fake = createFakeApi();
  state.client = { ...fake.client, inbox: inbox.client };
  state.inbox = inbox;
  return inbox;
}

/** The open peek, for calling its notification's callbacks as the peek's U and ↵ do. */
let openPeekRequest: PeekRequest | null = null;

function PeekProbe() {
  const peek = usePeek();
  openPeekRequest = peek;
  const note = peek?.notification;
  return (
    <output aria-label="peek">
      {peek ? `${peek.key} from ${peek.from}` : 'closed'}
      {note ? ` n=${note.id} comment=${note.commentId ?? ''} ${note.unread ? 'unread' : 'read'}` : ''}
    </output>
  );
}

function renderInbox(url = '/w/acme/inbox') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, refetchInterval: false } },
  });
  const root = createRootRoute({
    component: () => (
      <UIProvider>
        <Outlet />
        <PeekProbe />
        <TaskFieldToast />
      </UIProvider>
    ),
  });
  const inboxRoute = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/inbox',
    validateSearch: parseInboxSearch,
    component: function InboxRoute() {
      return <InboxScreen tab={inboxTabOf(inboxRoute.useSearch())} />;
    },
  });
  const taskRoute = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/p/$projectKey/$taskKey',
    component: function TaskRoute() {
      const { taskKey } = taskRoute.useParams() as { taskKey: string };
      const search = taskRoute.useSearch() as Record<string, string>;
      return (
        <p>
          task page {taskKey} n={search.n ?? ''} comment={search.comment ?? ''}
        </p>
      );
    },
  });
  const settingsRoute = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/settings/notifications',
    component: () => <p>notification settings page</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([inboxRoute, taskRoute, settingsRoute]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  render(
    <QueryClientProvider client={queryClient}>
      <WorkspaceProvider workspace={workspace}>
        <RouterProvider router={router} />
      </WorkspaceProvider>
    </QueryClientProvider>,
  );
  return { router, queryClient };
}

const inbox = () => state.inbox as FakeInbox;
const rowOf = (text: RegExp) => {
  const row = screen
    .getAllByRole('link')
    .concat(screen.queryAllByRole('button'))
    .find((element) => text.test(element.getAttribute('aria-label') ?? ''));
  if (!row) throw new Error(`no row ${text}`);
  return row;
};
const focusedRow = () => document.querySelector<HTMLElement>('[data-focused]');

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  resetInboxFocusForTests();
  resetFieldToastForTests();
  sessionStorage.clear();
  closePeek();
});

afterEach(() => {
  vi.useRealTimers();
  closePeek();
});

describe('the list', () => {
  it('shows Unread under Today, with the count in the tab, a group folded and the chips of the day', async () => {
    setUp();
    renderInbox();
    const today = await screen.findByRole('region', { name: 'Today' });
    expect(within(today).getByRole('heading', { name: /Today\s*8/ })).toBeInTheDocument();
    expect(screen.queryByRole('region', { name: 'Yesterday' })).toBeNull();
    expect(await screen.findByRole('radio', { name: 'Unread, 8' })).toBeChecked();
    expect(
      rowOf(/^Unread\. Tomás Ferrer mentioned you in a comment on PAY-1 Payout retries, 9:41\.$/),
    ).toBeInTheDocument();
    expect(rowOf(/^Unread\. review-bot mentioned you 3 times on PAY-142/)).toHaveAttribute(
      'aria-expanded',
      'false',
    );
    expect(rowOf(/claude-dev finished PAY-142 .* In review, for you/)).toBeInTheDocument();
    expect(within(today).getByText('Check again: today')).toBeInTheDocument();
    // The lead and the chip at the end of the task line.
    expect(within(today).getAllByText('Due today')).toHaveLength(2);
    // The mention's text, with the viewer's name drawn as a mention.
    expect(within(today).getByText('@Ana Ruiz', { selector: '[data-mention]' })).toBeInTheDocument();
  });

  it('switches to All with V and back, and All shows read rows under Yesterday and Earlier', async () => {
    setUp();
    const { router } = renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    await user.keyboard('v');
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'all' }));
    const yesterday = await screen.findByRole('region', { name: 'Yesterday' });
    expect(
      rowOf(/^#482 opened moved PAY-142 Retry failed payouts to In review, waiting on you, 16:20\.$/),
    ).toBeInTheDocument();
    expect(within(yesterday).getByText('#482 opened')).toBeInTheDocument();
    expect(screen.getByRole('region', { name: 'Earlier' })).toHaveTextContent('Nov 20');
    await user.keyboard('v');
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    await user.click(screen.getByRole('radio', { name: 'All' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'all' }));
  });

  it('opens and closes a group with → and ←, and with a click', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    await user.keyboard('jjj');
    const group = rowOf(/review-bot mentioned you 3 times/);
    expect(focusedRow()).toContainElement(group);
    await user.keyboard('{ArrowRight}');
    const list = await screen.findByRole('list', { name: '3 notifications' });
    expect(within(list).getAllByRole('listitem')).toHaveLength(3);
    expect(within(list).getAllByText('Note')).toHaveLength(2);
    expect(group).toHaveAttribute('aria-expanded', 'true');
    await user.keyboard('{ArrowLeft}');
    expect(screen.queryByRole('list', { name: '3 notifications' })).toBeNull();
    await user.click(group);
    expect(await screen.findByRole('list', { name: '3 notifications' })).toBeInTheDocument();
  });

  it('pages 50 at a time with Load 50 more', async () => {
    const items = Array.from({ length: 60 }, (_, index) =>
      notification({
        kind: 'assigned',
        createdAt: new Date(NOW.getTime() - (index + 1) * 60_000).toISOString(),
      }),
    );
    setUp(items);
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    expect(screen.getByText('Showing 50 of 60')).toBeInTheDocument();
    await userEvent.setup().click(screen.getByRole('button', { name: 'Load 50 more' }));
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(60));
    expect(screen.queryByRole('button', { name: 'Load 50 more' })).toBeNull();
    expect(inbox().calls.list.at(-1)).toMatchObject({ tab: 'unread', cursor: '50', limit: 50 });
  });
});

describe('keys', () => {
  it('moves with J and K and opens the task with ↵, passing ?n= and the mention’s comment', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    await user.keyboard('j');
    expect(focusedRow()).toContainElement(rowOf(/Tomás Ferrer mentioned you/));
    await user.keyboard('jk');
    expect(focusedRow()).toContainElement(rowOf(/Tomás Ferrer mentioned you/));
    const mention = inbox().items[0] as Notification;
    await user.keyboard('{Enter}');
    expect(await screen.findByText(`task page PAY-1 n=${mention.id} comment=${COMMENT}`)).toBeInTheDocument();
  });

  it('opens an assignment without ?comment= on a click', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const assigned = inbox().items[5] as Notification;
    await userEvent.setup().click(rowOf(/Tomás Ferrer assigned you PAY-2/));
    expect(await screen.findByText(`task page PAY-2 n=${assigned.id} comment=`)).toBeInTheDocument();
  });

  it('peeks the focused row’s task with Space', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    await user.keyboard('j ');
    expect(screen.getByRole('status', { name: 'peek' })).toHaveTextContent('PAY-1 from Inbox');
    await user.keyboard(' ');
    expect(screen.getByRole('status', { name: 'peek' })).toHaveTextContent('closed');
  });

  it('gives the peek the row’s notification, which U in the peek marks and J / K follow', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    const [mention, finished] = inbox().items as [Notification, Notification];
    await user.keyboard('j ');
    const probe = screen.getByRole('status', { name: 'peek' });
    expect(probe).toHaveTextContent(`PAY-1 from Inbox n=${mention.id} comment=${COMMENT} unread`);

    // The peek's U (PeekHost binds it) marks the notification; the Inbox's own U stays off meanwhile.
    act(() => openPeekRequest?.notification?.toggleRead());
    await waitFor(() => expect(inbox().calls.read).toEqual([[mention.id]]));
    await waitFor(() => expect(probe).toHaveTextContent(`n=${mention.id} comment=${COMMENT} read`));
    await user.keyboard('u');
    expect(inbox().calls.read).toEqual([[mention.id]]);
    expect(inbox().calls.unread).toEqual([]);
    act(() => openPeekRequest?.notification?.toggleRead());
    await waitFor(() => expect(inbox().calls.unread).toEqual([[mention.id]]));

    // J in the peek: the focus follows, and so does the notification.
    act(() => movePeek(finished.task.key));
    await waitFor(() =>
      expect(probe).toHaveTextContent(`${finished.task.key} from Inbox n=${finished.id} comment= unread`),
    );
    expect(focusedRow()).toContainElement(rowOf(/claude-dev/));
  });

  it('marks the focused row read with U, keeps it in Unread, and unread again with U', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    await user.keyboard('j');
    const mention = inbox().items[0] as Notification;
    await user.keyboard('u');
    await waitFor(() => expect(inbox().calls.read).toEqual([[mention.id]]));
    const row = rowOf(/Tomás Ferrer mentioned you/);
    expect(row.getAttribute('aria-label')).not.toMatch(/^Unread/);
    expect(await screen.findByRole('radio', { name: 'Unread, 7' })).toBeInTheDocument();
    await user.keyboard('u');
    await waitFor(() => expect(inbox().calls.unread).toEqual([[mention.id]]));
    expect(rowOf(/Tomás Ferrer mentioned you/).getAttribute('aria-label')).toMatch(/^Unread\./);
  });

  it('marks a whole group with U', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    await user.keyboard('jjju');
    const ids = inbox()
      .items.slice(2, 5)
      .map((item) => item.id);
    await waitFor(() => expect(inbox().calls.read).toEqual([ids]));
  });

  it('marks all read with ⇧U, before the page loaded, and ⌘Z puts back exactly those', async () => {
    const items = sampleItems();
    setUp(items);
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    // Arrived after the page loaded: stays unread.
    const late = notification({
      kind: 'assigned',
      createdAt: new Date(NOW.getTime() + 60_000).toISOString(),
    });
    inbox().items.unshift(late);
    const user = userEvent.setup();
    await user.keyboard('{Shift>}U{/Shift}');
    await waitFor(() => expect(inbox().calls.readAll).toHaveLength(1));
    expect(Date.parse(inbox().calls.readAll[0] as string)).toBeLessThanOrEqual(NOW.getTime());
    expect(await screen.findByText('Marked 8 as read')).toBeInTheDocument();
    expect(await screen.findByText('Nothing new')).toBeInTheDocument();
    expect(late.readAt).toBeNull();
    await user.keyboard('{Control>}z{/Control}');
    await waitFor(() => expect(inbox().calls.unread).toHaveLength(1));
    expect(new Set(inbox().calls.unread[0])).toEqual(
      new Set(items.filter((item) => item.id !== late.id && item.readAt == null).map((item) => item.id)),
    );
    expect(await screen.findByRole('region', { name: 'Today' })).toBeInTheDocument();
    expect(rowOf(/Tomás Ferrer mentioned you/).getAttribute('aria-label')).toMatch(/^Unread\./);
  });

  it('opens the status picker over the focused row with S, on its task', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const user = userEvent.setup();
    await user.keyboard('j');
    // The task loads for the focused row; S then opens its picker.
    await waitFor(async () => {
      await user.keyboard('s');
      expect(screen.getByRole('menu', { name: /status/i })).toBeInTheDocument();
    });
  });
});

describe('states', () => {
  it('says nothing has arrived yet, with a way to the settings', async () => {
    setUp([]);
    const { router } = renderInbox();
    const empty = await screen.findByRole('heading', { name: 'Nothing here yet' });
    const box = empty.parentElement as HTMLElement;
    await userEvent.setup().click(within(box).getByRole('button', { name: 'Notification settings' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/w/acme/settings/notifications'));
  });

  it('says nothing is new when everything was read', async () => {
    setUp([notification({ kind: 'assigned', readAt: local(28, 9) })]);
    renderInbox();
    expect(await screen.findByRole('heading', { name: 'Nothing new' })).toBeInTheDocument();
    expect(
      screen.getByText("You've read everything. Older notifications are under All."),
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Mark all read/ })).toBeDisabled();
  });

  it('shows loading rows until the feed answers', async () => {
    setUp();
    let release = () => {};
    const list = inbox().client.list;
    inbox().client.list = (input) =>
      new Promise((resolve) => {
        release = () => resolve(list(input));
      });
    renderInbox();
    expect(await screen.findByRole('status', { name: 'Loading your notifications' })).toBeInTheDocument();
    act(() => release());
    expect(await screen.findByRole('region', { name: 'Today' })).toBeInTheDocument();
  });

  it('says it could not load, and tries again', async () => {
    setUp();
    inbox().failList = true;
    renderInbox();
    expect(await screen.findByText(/Couldn't load your notifications\./)).toBeInTheDocument();
    inbox().failList = false;
    await userEvent.setup().click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('region', { name: 'Today' })).toBeInTheDocument();
  });
});

describe('usage events', () => {
  it('records the filter, what was done with a notification, and the keys', async () => {
    setUp();
    renderInbox();
    await screen.findByRole('region', { name: 'Today' });
    const events = recordUsage();
    const user = userEvent.setup();
    await user.keyboard('ju');
    await waitFor(() => expect(inbox().calls.read).toHaveLength(1));
    await user.keyboard('u');
    await waitFor(() => expect(inbox().calls.unread).toHaveLength(1));
    await user.click(screen.getByRole('radio', { name: /^All/ }));
    await user.keyboard('v');
    await waitFor(() => expect(screen.getByRole('radio', { name: /^Unread/ })).toBeChecked());
    await user.keyboard('j');
    act(() => (focusedRow() as HTMLElement).querySelector<HTMLElement>('a')?.focus());
    await user.keyboard('{Enter}');
    await screen.findByText(/^task page/);
    expect(events).toEqual([
      ['shortcut', 'J'],
      ['shortcut', 'U'],
      ['inbox.action', 'read'],
      ['shortcut', 'U'],
      ['inbox.action', 'unread'],
      ['inbox.filter', 'all'],
      ['shortcut', 'V'],
      ['inbox.filter', 'unread'],
      ['shortcut', 'J'],
      ['shortcut', '↵'],
      ['inbox.action', 'open'],
      ['task.open', 'page'],
    ]);
  });
});
