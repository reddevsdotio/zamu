import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, configure, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type {
  GetHomeInput,
  Home,
  HomeAgent,
  HomeGroup,
  HomeItem,
  HomeTab,
  Me,
  TaskListItem,
  UserRef,
} from '@zamu/contracts';
import { HOME_GROUPS_BY_TAB, HOME_TABS } from '@zamu/contracts';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { closePeek, usePeek } from '~/features/peek/store';
import { readTaskNavigation } from '~/features/views';
import { renderInWorkspace, testWorkspace } from '~/lib/testing';
import { UIProvider } from '~/ui';
import { recordUsage } from '~/ui/usage.testing';
import { HomeRow } from './HomeRow';
import { HomeScreen, resetHomeShownAllForTests } from './HomeScreen';
import { resetOpenGroupsForTests } from './open-groups';
import { parseHomeSearch } from './search';

// Home against an in-memory /api/v1 client inside a real TanStack router, so the tab and the filter
// go through the URL.

configure({ asyncUtilTimeout: 5000 });
vi.setConfig({ testTimeout: 30_000 });

const api = vi.hoisted(() => ({ current: null as null | { client: unknown; calls: GetHomeInput[] } }));

/** The test workspace (/w/acme) around the fake client. */
const workspace = (() => {
  const forward = (path: string[]): unknown =>
    new Proxy(() => {}, {
      get: (_target, key) => (typeof key === 'string' ? forward([...path, key]) : undefined),
      apply: (_target, _this, args) => {
        // biome-ignore lint/suspicious/noExplicitAny: walking the fake client by path
        const fn = path.reduce<any>((node, key) => node[key], api.current?.client);
        return fn(...args);
      },
    });
  const client = forward([]);
  return testWorkspace(client);
})();

// ---------------------------------------------------------------------------
// Fixtures
// ---------------------------------------------------------------------------

const MIN = 60_000;
// useNow() moves in 30-second steps: 45 seconds keep each time on the minute it names.
const ago = (ms: number) => new Date(Date.now() - ms - 45_000).toISOString();

const ANA: UserRef = { id: '00000000-0000-4000-8000-000000000001', name: 'Ana Ruiz', kind: 'person' };
const TOMAS: UserRef = { id: '00000000-0000-4000-8000-000000000002', name: 'Tomás Berg', kind: 'person' };
const CLAUDE = { id: '00000000-0000-4000-8000-000000000003', name: 'claude-dev', kind: 'agent' as const };
const PAY = {
  id: '10000000-0000-4000-8000-000000000001',
  key: 'PAY',
  name: 'Payments',
  priority: 'normal' as const,
};
const WEB = {
  id: '10000000-0000-4000-8000-000000000002',
  key: 'WEB',
  name: 'Website',
  priority: 'normal' as const,
};

let ids = 0;
function task(key: string, title: string, overrides: Partial<TaskListItem> = {}): TaskListItem {
  ids += 1;
  const project = key.startsWith('PAY') ? PAY : WEB;
  return {
    id: `20000000-0000-4000-8000-${String(ids).padStart(12, '0')}`,
    key,
    number: Number(key.split('-')[1]),
    project,
    title,
    status: 'todo',
    priority: 'medium',
    assignee: null,
    milestone: null,
    cycle: null,
    cycleAddedAt: null,
    rank: 'a',
    locked: [],
    hidden: false,
    hiddenAt: null,
    labels: [],
    dueDate: null,
    subtaskProgress: { done: 0, total: 0 },
    blocked: false,
    createdAt: ago(600 * MIN),
    updatedAt: ago(60 * MIN),
    ...overrides,
  } as TaskListItem;
}

const asAssignee = (user: UserRef, responsible: UserRef | null = null) => ({ ...user, responsible });

const REVIEW: HomeItem = {
  task: task('PAY-120', 'Idempotency keys for payouts', {
    status: 'in_review',
    priority: 'high',
    assignee: asAssignee(CLAUDE, ANA),
    // M6: four checked, one waived, one open.
    criteriaProgress: { settled: 5, open: 1, waived: 1, total: 6 },
  }),
  reason: { kind: 'review', requestedBy: CLAUDE, onBehalfOf: ANA, waitingOn: ANA, at: ago(40 * MIN) },
  relation: 'agent',
  pills: [{ kind: 'blocks', count: 2 }],
};
const MENTION: HomeItem = {
  task: task('PAY-142', 'Retry failed payouts with exponential backoff', {
    status: 'in_progress',
    assignee: asAssignee(CLAUDE, ANA),
    dueDate: '2026-10-31',
    criteriaProgress: { settled: 1, open: 1, waived: 0, total: 2 },
  }),
  reason: {
    kind: 'mention',
    author: TOMAS,
    onBehalfOf: null,
    mentioned: ANA,
    comment: { id: '30000000-0000-4000-8000-000000000001', excerpt: 'Can you check this?' },
    at: ago(25 * 60 * MIN),
  },
  relation: null,
  pills: [
    { kind: 'blocked' },
    { kind: 'overdue', daysOverdue: 3 },
    { kind: 'cycle', cycle: { number: 12, name: null } },
  ],
};
const BLOCKED: HomeItem = {
  task: task('WEB-193', 'Store release 1.22.0 with the offline cache', {
    assignee: asAssignee(ANA),
    blocked: true,
  }),
  reason: {
    kind: 'blocked',
    blockers: [{ key: 'WEB-166', title: 'Offline cache', status: 'in_progress', assignee: null }],
  },
  relation: 'assignee',
  pills: [],
};
const ASSIGNED: HomeItem = {
  task: task('WEB-13', 'Answer the open store-review questions', {
    assignee: asAssignee(ANA),
    priority: 'urgent',
  }),
  reason: { kind: 'assigned' },
  relation: 'assignee',
  pills: [],
};

// M7: a merge closed it with criteria open (frames 064, 065), and a check-again day that has come.
// The M7 tests fix the clock at TODAY (local noon), so "yesterday" and "today" don't follow the real one.
const TODAY = new Date(2026, 10, 2, 12);
const localIso = (day: number, hour = 9) => new Date(2026, 10, day, hour).toISOString();
const MERGED: HomeItem = {
  task: task('PAY-150', 'Payout report export', {
    status: 'done',
    assignee: asAssignee(ANA),
    criteriaProgress: { settled: 4, open: 2, waived: 0, total: 6 },
  }),
  reason: {
    kind: 'mergedOpen',
    pullRequest: {
      provider: 'github',
      number: 479,
      title: 'Payout report export',
      url: 'https://github.com/northwind/payments/pull/479',
    },
    openCriteria: 2,
    openDoneItems: 0,
    at: localIso(1),
  },
  relation: 'assignee',
  pills: [],
};
const MERGED_ITEMS: HomeItem = {
  task: task('WEB-31', 'Rate-limit the public search endpoint', { status: 'done' }),
  reason: {
    kind: 'mergedOpen',
    pullRequest: {
      provider: 'gitlab',
      number: 88,
      title: 'Rate limit',
      url: 'https://gitlab.com/northwind/web/-/merge_requests/88',
    },
    openCriteria: 1,
    openDoneItems: 2,
    at: new Date(2026, 9, 30, 9).toISOString(),
  },
  relation: null,
  pills: [],
};
const CHECK_AGAIN: HomeItem = {
  task: task('PAY-131', 'Rotate the bank API certificate', {
    assignee: asAssignee(ANA),
    checkAgain: { on: '2026-11-02', reason: 'The bank issues the new certificate on Nov 1.' },
  }),
  reason: {
    kind: 'checkAgain',
    on: '2026-11-02',
    reason: 'The bank issues the new certificate on Nov 1.',
    daysAgo: 0,
  },
  relation: 'assignee',
  pills: [],
};

// M10: one task per drift kind, "started" in Backlog and in Todo, then more settled ones (PAY-3xx).
const driftItem = (
  key: string,
  title: string,
  drift: 'settled' | 'started' | 'quiet',
  overrides: Partial<TaskListItem> = {},
  since: string | null = null,
): HomeItem => ({
  task: task(key, title, { assignee: asAssignee(CLAUDE, ANA), ...overrides }),
  reason: { kind: 'drift', drift, since },
  relation: 'agent',
  pills: [],
});
const DRIFTING: HomeItem[] = [
  driftItem('PAY-160', 'Refund receipts by email', 'settled', { status: 'in_progress' }),
  driftItem('PAY-161', 'Show fees on the payout page', 'started', { status: 'todo' }),
  driftItem('WEB-41', 'Cookie banner wording', 'started', { status: 'backlog' }),
  driftItem(
    'WEB-42',
    'Compress the hero images',
    'quiet',
    { status: 'in_progress', updatedAt: ago(20 * 24 * 60 * MIN) },
    ago(12 * 24 * 60 * MIN),
  ),
];

function group(key: HomeGroup['key'], items: HomeItem[], total = items.length): HomeGroup {
  return { key, total, items };
}

const CLAUDE_CARD: HomeAgent = {
  agent: asAssignee(CLAUDE, ANA),
  state: 'working',
  currentTask: {
    key: 'WEB-146',
    title: 'Long labels clip on the home screen',
    status: 'in_progress',
    project: WEB,
    since: ago(22 * MIN),
  },
  counts: { assigned: 58, inReview: 6, blocked: 2, changesToday: 41 },
  recent: [
    {
      kind: 'activity',
      id: '7',
      task: { key: 'PAY-120', title: 'Idempotency keys', status: 'in_review', project: PAY },
      type: 'task.updated',
      changes: [{ field: 'status', from: 'in_progress', to: 'in_review' }],
      at: ago(120 * MIN),
    },
  ],
  lastActivityAt: ago(120 * MIN),
};

interface FakeOptions {
  /** A new workspace: no projects yet. */
  noProjects?: boolean;
  /** Mine with nothing waiting (frame 102). */
  clear?: boolean;
  /** M7: rows in "Merged with open criteria" and "Check again". */
  m7?: boolean;
  /** Extra recent reviews on Mine, after PAY-120. */
  reviews?: number;
  /** Reviews older than a week on Mine. */
  older?: number;
  /** Mine has only older reviews. */
  onlyOlder?: boolean;
  /** M10: rows in "Status out of date": the four of DRIFTING, then settled ones. */
  drift?: number;
}

function reviewItem(n: number, minutes: number): HomeItem {
  return {
    task: task(`PAY-${200 + n}`, `Review number ${n}`, {
      status: 'in_review',
      assignee: asAssignee(CLAUDE, ANA),
    }),
    reason: { kind: 'review', requestedBy: CLAUDE, onBehalfOf: ANA, waitingOn: ANA, at: ago(minutes * MIN) },
    relation: 'agent',
    pills: [],
  };
}

const range = (count: number, from = 0) => Array.from({ length: count }, (_, index) => from + index);

function homeFor(tab: HomeTab, options: FakeOptions): Home {
  const drifting = [
    ...DRIFTING,
    ...range(20).map((n) => driftItem(`PAY-${300 + n}`, `Settled number ${n}`, 'settled')),
  ].slice(0, options.drift ?? 0);
  const byTab: Record<HomeTab, HomeGroup[]> = {
    mine: options.clear
      ? [
          group('review', []),
          group('reviewOlder', []),
          group('mergedOpen', []),
          group('checkAgain', []),
          group('mentions', []),
          group('blocked', []),
          group('overdue', []),
          group('drift', drifting),
          group('assigned', [ASSIGNED], 4),
        ]
      : [
          group(
            'review',
            options.onlyOlder
              ? []
              : [REVIEW, ...range(options.reviews ?? 0).map((n) => reviewItem(n, 60 + n))],
          ),
          group(
            'reviewOlder',
            range(options.onlyOlder ? 3 : (options.older ?? 0), 50).map((n) =>
              reviewItem(n, 60 * 24 * (40 - n + 50)),
            ),
          ),
          group('mergedOpen', options.m7 ? [MERGED] : []),
          group('checkAgain', options.m7 ? [CHECK_AGAIN] : []),
          group('mentions', [MENTION]),
          group('blocked', [BLOCKED]),
          group('overdue', []),
          group('drift', drifting),
          group('assigned', [ASSIGNED], 34),
        ],
    everyone: [
      group('review', [{ ...REVIEW, relation: null }]),
      group('reviewOlder', []),
      group('mergedOpen', options.m7 ? [{ ...MERGED, relation: null }, MERGED_ITEMS] : []),
      group('blocked', [{ ...BLOCKED, relation: null }]),
      group('overdue', []),
      group('dueThisWeek', []),
      group(
        'drift',
        drifting.map((entry) => ({ ...entry, relation: null })),
      ),
    ],
    agents: [group('waiting', [{ ...REVIEW, relation: null }])],
  };
  const groups = byTab[tab];
  expect(groups.map((entry) => entry.key)).toEqual(HOME_GROUPS_BY_TAB[tab]);
  return {
    tab,
    generatedAt: new Date().toISOString(),
    counts: { mine: options.clear ? 0 : 3, everyone: 2, agents: 1 },
    deadlines:
      tab === 'agents'
        ? []
        : [
            {
              kind: 'cycle',
              project: PAY,
              cycle: { number: 12, name: null, startsOn: '2026-10-27', endsOn: '2026-11-09' },
              daysLeft: 7,
              progress: { done: 3, total: 9 },
            },
          ],
    groups,
    agents: tab === 'agents' ? [CLAUDE_CARD] : [],
  };
}

function createFake(options: FakeOptions = {}) {
  const calls: GetHomeInput[] = [];
  const me: Me = {
    user: { ...ANA, email: 'ana@example.com', responsible: null, theme: 'system' },
    workspace: { id: '40000000-0000-4000-8000-000000000001', name: 'Northwind Labs', slug: 'northwind' },
    role: 'owner',
    auth: { method: 'session', scope: null },
  } as Me;
  const client = {
    home: {
      get: async (input: GetHomeInput) => {
        calls.push(input);
        return homeFor(input.tab, options);
      },
      counts: async () => ({ review: 1, mentions: 1, blocked: 1, overdue: 0, total: 3 }),
    },
    me: { get: async () => me },
    members: { list: async () => ({ items: [] }) },
    projects: {
      list: async () => ({
        items: (options.noProjects ? [] : [PAY, WEB]).map((project) => ({
          ...project,
          description: null,
          usesMilestones: true,
          usesCycles: true,
          currentCycle: null,
          repository: null,
          createdAt: ago(0),
          updatedAt: ago(0),
          openCounts: { backlog: 0, todo: 0, in_progress: 0, in_review: 0 },
          openCount: 0,
          lastActivityAt: ago(0),
          assignees: [],
        })),
      }),
    },
    labels: {
      list: async ({ project }: { project: string }) => ({
        items: [
          {
            id: `${project === 'PAY' ? '5' : '6'}0000000-0000-4000-8000-000000000001`,
            name: 'backend',
            color: 3,
            source: 'app',
            usageCount: 2,
          },
        ],
      }),
    },
    milestones: { list: async () => ({ items: [] }) },
    cycles: { list: async () => ({ items: [] }) },
  };
  return { client, calls };
}

function PeekProbe() {
  const peek = usePeek();
  return <output aria-label="peek">{peek ? `${peek.key} from ${peek.from}` : 'closed'}</output>;
}

function renderHome(url = '/w/acme') {
  const queryClient = new QueryClient({
    defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false, refetchInterval: false } },
  });
  const root = createRootRoute({
    component: () => (
      <UIProvider>
        <Outlet />
        <PeekProbe />
      </UIProvider>
    ),
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace',
    validateSearch: parseHomeSearch,
    component: function HomeRoute() {
      return <HomeScreen search={home.useSearch()} />;
    },
  });
  const taskPage = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/p/$projectKey/$taskKey',
    component: function TaskRoute() {
      return <p>task page {(taskPage.useParams() as { taskKey: string }).taskKey}</p>;
    },
  });
  const membersPage = createRoute({
    getParentRoute: () => root,
    path: '/w/$workspace/settings/members',
    component: () => <p>members page</p>,
  });
  const router = createRouter({
    routeTree: root.addChildren([home, taskPage, membersPage]),
    history: createMemoryHistory({ initialEntries: [url] }),
  });
  const { unmount } = renderInWorkspace(
    <QueryClientProvider client={queryClient}>
      <RouterProvider router={router} />
    </QueryClientProvider>,
    { workspace },
  );
  return { router, unmount };
}

const row = (key: string) => {
  const element = document.querySelector<HTMLElement>(`[data-task-key="${key}"]`);
  if (!element) throw new Error(`no row ${key}`);
  return element;
};

const header = (name: RegExp) => screen.getByRole('button', { name });
const openGroup = async (user: ReturnType<typeof userEvent.setup>, name: RegExp) => {
  const button = header(name);
  if (button.getAttribute('aria-expanded') !== 'true') await user.click(button);
};

beforeEach(() => {
  api.current = createFake();
  sessionStorage.clear();
  localStorage.clear();
  resetOpenGroupsForTests();
  resetHomeShownAllForTests();
});

afterEach(() => {
  act(() => closePeek());
});

describe('Home', () => {
  it('shows one header line, the deadlines, and the groups with only the first one open', async () => {
    renderHome();
    await screen.findByText('Idempotency keys for payouts');
    expect(screen.getByRole('heading', { level: 1, name: 'Home' })).toBeInTheDocument();
    expect(screen.queryByText(/Good (morning|afternoon|evening)/)).toBeNull();
    expect(screen.getByRole('tab', { name: /Mine/ })).toHaveAttribute('aria-selected', 'true');
    expect(screen.getByRole('tab', { name: /Everyone/ })).toHaveTextContent('Everyone2');
    expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
      'Needs your review1Agents and teammates asked you to look',
      'Mentions1Unanswered',
      'Blocked1Your tasks waiting on another task',
      'Assigned to you34By priority, then due date',
    ]);
    expect(header(/^Needs your review/)).toHaveAttribute('aria-expanded', 'true');
    expect(header(/^Mentions/)).toHaveAttribute('aria-expanded', 'false');
    expect(header(/^Assigned to you/)).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('[data-task-key="PAY-142"]')).toBeNull();
    const deadlines = screen.getByRole('region', { name: 'Deadlines' });
    expect(
      within(deadlines).getByRole('link', { name: /Cycle 12, ends Nov 9, in 6 days/ }),
    ).toBeInTheDocument();
    expect(api.current?.calls[0]).toEqual({ tab: 'mine' });
  });

  it('draws rows with the key, one pill and the age, and the project name on hover', async () => {
    const user = userEvent.setup();
    renderHome();
    await screen.findByText('Idempotency keys for payouts');
    // Open criteria come before "blocks 2"; no avatar, no "why" line, no status glyph in review.
    expect(row('PAY-120')).toHaveTextContent('PAY-120Idempotency keys for payouts4 of 6 criteria40 min');
    expect(row('PAY-120')).toHaveAttribute('title', 'Payments');
    // The one glyph is the priority mark of a High task.
    expect(
      within(row('PAY-120'))
        .getAllByRole('img')
        .map((glyph) => glyph.getAttribute('aria-label')),
    ).toEqual(['Priority: High']);

    await openGroup(user, /^Mentions/);
    // Blocked wins over overdue and the cycle; the mention names its author.
    expect(row('PAY-142')).toHaveTextContent('Blocked');
    expect(row('PAY-142')).not.toHaveTextContent(/overdue|Cycle/);
    expect(row('PAY-142')).toHaveTextContent('Tomás · 1 d');
    expect(row('PAY-142').querySelector('[data-due]')).toBeNull();

    await openGroup(user, /^Blocked/);
    expect(row('WEB-193')).toHaveTextContent('Waits on WEB-166');

    await openGroup(user, /^Assigned to you/);
    expect(row('WEB-13')).toBeInTheDocument();
    expect(
      screen.getByText('Showing 1 of 34. Filter by project or label to see the rest.'),
    ).toBeInTheDocument();
  });

  it('shows five rows, then "Show N more" and "Show fewer"', async () => {
    api.current = createFake({ reviews: 7 });
    const user = userEvent.setup();
    renderHome();
    await screen.findByText('Idempotency keys for payouts');
    expect(document.querySelectorAll('[data-task-key]')).toHaveLength(5);
    await user.click(screen.getByRole('button', { name: 'Show 3 more' }));
    expect(document.querySelectorAll('[data-task-key]')).toHaveLength(8);
    await user.click(screen.getByRole('button', { name: 'Show fewer' }));
    expect(document.querySelectorAll('[data-task-key]')).toHaveLength(5);

    // With a row focused, Space on the line opens it instead of peeking.
    await user.keyboard('j');
    await waitFor(() => expect(row('PAY-120')).toHaveAttribute('data-focused', 'true'));
    act(() => screen.getByRole('button', { name: 'Show 3 more' }).focus());
    await user.keyboard(' ');
    expect(document.querySelectorAll('[data-task-key]')).toHaveLength(8);
    expect(screen.getByRole('status', { name: 'peek' })).toHaveTextContent('closed');
  });

  it('keeps reviews older than a week behind their own line, oldest first', async () => {
    api.current = createFake({ older: 7 });
    const user = userEvent.setup();
    renderHome();
    await screen.findByText('Idempotency keys for payouts');
    expect(screen.getByRole('heading', { level: 2, name: /^Needs your review8/ })).toBeInTheDocument();
    const older = screen.getByRole('button', { name: /^Older than a week7/ });
    expect(older).toHaveAttribute('aria-expanded', 'false');
    expect(document.querySelector('[data-task-key="PAY-250"]')).toBeNull();
    await user.click(older);
    expect(older).toHaveTextContent('Oldest first');
    expect(row('PAY-250')).toHaveTextContent('5 w');
    expect(document.querySelectorAll('[data-task-key]')).toHaveLength(6);
    expect(screen.getByRole('button', { name: 'Show 2 more' })).toBeInTheDocument();
  });

  it('shows older reviews as Needs review rows when no recent review waits', async () => {
    api.current = createFake({ onlyOlder: true });
    renderHome();
    await screen.findByText('Review number 50');
    expect(screen.getByRole('heading', { level: 2, name: /^Needs your review3/ })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /^Older than a week/ })).toBeNull();
    expect(document.querySelectorAll('[data-task-key]')).toHaveLength(3);
  });

  it('remembers the groups the person opened and collapsed', async () => {
    const user = userEvent.setup();
    const first = renderHome();
    await screen.findByText('Idempotency keys for payouts');
    await user.click(header(/^Needs your review/));
    await user.click(header(/^Mentions/));
    expect(row('PAY-142')).toBeInTheDocument();
    first.unmount();
    renderHome();
    expect(await screen.findByText('Retry failed payouts with exponential backoff')).toBeInTheDocument();
    expect(header(/^Needs your review/)).toHaveAttribute('aria-expanded', 'false');
    expect(header(/^Mentions/)).toHaveAttribute('aria-expanded', 'true');
  });

  it.each(['', '?tab=everyone', '?tab=agents'])(
    'marks a High task before its title on /%s',
    async (query) => {
      renderHome(`/w/acme${query}`);
      const title = await screen.findByText('Idempotency keys for payouts');
      expect(title.previousElementSibling).toBe(
        within(row('PAY-120')).getByRole('img', { name: 'Priority: High' }),
      );
    },
  );

  it.each(HOME_TABS.flatMap((tab) => HOME_GROUPS_BY_TAB[tab].map((key) => [tab, key] as const)))(
    'marks only Urgent and High rows on %s in %s',
    (tab, key) => {
      for (const [priority, mark] of [
        ['urgent', 'Priority: Urgent'],
        ['high', 'Priority: High'],
        ['medium', null],
        ['low', null],
        ['none', null],
      ] as const) {
        const { container, unmount } = renderInWorkspace(
          <HomeRow
            item={{ ...REVIEW, task: { ...REVIEW.task, priority } }}
            tab={tab}
            group={key}
            now={null}
            focused={false}
            selected={false}
            onFocus={() => {}}
            onClick={() => {}}
          />,
          { workspace },
        );
        expect(screen.queryByRole('img', { name: /^Priority/ })?.getAttribute('aria-label') ?? null).toBe(
          mark,
        );
        // The other rows keep an empty slot of the mark's size, hidden from assistive tech, so titles line up.
        const slots = container.querySelectorAll('[data-priority]');
        expect(slots).toHaveLength(1);
        expect(slots[0]?.getAttribute('aria-hidden')).toBe(mark ? null : 'true');
        unmount();
      }
    },
  );

  it('switches tabs through the URL', async () => {
    const user = userEvent.setup();
    const { router } = renderHome();
    await screen.findByText('Idempotency keys for payouts');
    await user.click(screen.getByRole('tab', { name: /Everyone/ }));
    await waitFor(() => expect(router.state.location.search).toEqual({ tab: 'everyone' }));
    expect(await screen.findByRole('heading', { level: 2, name: /^Needs review/ })).toBeInTheDocument();
    // Everyone names who a row waits on.
    expect(row('PAY-120')).toHaveTextContent('Ana · 40 min');
    expect(row('PAY-120')).toHaveTextContent('4 of 6 criteria');
  });

  it('shows agent cards and what waits on a person on Agents, without deadlines', async () => {
    renderHome('/w/acme?tab=agents');
    const card = await screen.findByRole('article', { name: 'claude-dev' });
    expect(within(card).getByText('Working')).toBeInTheDocument();
    expect(within(card).getByText('acts for Ana')).toBeInTheDocument();
    expect(within(card).getByText('Long labels clip on the home screen')).toBeInTheDocument();
    expect(within(card).getByText('for 22 min')).toBeInTheDocument();
    expect(card).toHaveTextContent('58 assigned');
    expect(card).toHaveTextContent('41 changes today');
    expect(within(card).getByText('moved to In review')).toBeInTheDocument();
    expect(screen.getByRole('heading', { level: 2, name: /Waiting on a person/ })).toBeInTheDocument();
    expect(row('PAY-120')).toHaveTextContent('for Ana · 40 min');
    expect(screen.queryByRole('region', { name: 'Deadlines' })).toBeNull();
  });

  it('says all clear when nothing waits, and can still show the assigned tasks', async () => {
    api.current = createFake({ clear: true });
    const user = userEvent.setup();
    renderHome();
    expect(await screen.findByRole('heading', { name: 'All clear' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'Nothing waits on you: no reviews, mentions, blocked or overdue work. Your 4 assigned tasks are on track.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'See assigned tasks' }));
    expect(await screen.findByRole('heading', { level: 2, name: /Assigned to you/ })).toBeInTheDocument();
    expect(row('WEB-13')).toBeInTheDocument();
  });

  it('shows the first steps in a workspace without projects', async () => {
    api.current = createFake({ clear: true, noProjects: true });
    const user = userEvent.setup();
    const { router } = renderHome();
    expect(await screen.findByRole('heading', { name: 'Nothing to show yet' })).toBeInTheDocument();
    expect(screen.queryByRole('heading', { name: 'All clear' })).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Create a project' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'New project' })).toBeInTheDocument();
    // Ana owns the workspace, so she sees the agent step too.
    await user.click(screen.getByRole('button', { name: 'Open Members' }));
    await waitFor(() => expect(router.state.location.pathname).toBe('/w/acme/settings/members'));
  });

  it('moves over the rows on screen with J / K, peeks with Space and opens with Enter', async () => {
    api.current = createFake({ reviews: 7 });
    const user = userEvent.setup();
    const { router } = renderHome();
    await screen.findByText('Idempotency keys for payouts');
    await openGroup(user, /^Mentions/);
    // J skips the five hidden reviews and the "Show 3 more" line.
    await user.keyboard('jjjjj');
    await waitFor(() => expect(row('PAY-203')).toHaveAttribute('data-focused', 'true'));
    await user.keyboard('j');
    await waitFor(() => expect(row('PAY-142')).toHaveAttribute('data-focused', 'true'));
    await user.keyboard('k');
    await waitFor(() => expect(row('PAY-203')).toHaveAttribute('data-focused', 'true'));

    await user.keyboard(' ');
    expect(screen.getByRole('status', { name: 'peek' })).toHaveTextContent('PAY-203 from Home');
    act(() => closePeek());

    await user.keyboard('x');
    expect(row('PAY-203')).toHaveAttribute('data-selected', 'true');

    await user.keyboard('{Enter}');
    expect(await screen.findByText('task page PAY-203')).toBeInTheDocument();
    expect(router.state.location.pathname).toBe('/w/acme/p/PAY/PAY-203');
    expect(readTaskNavigation(workspace.id)).toMatchObject({
      keys: ['PAY-120', 'PAY-200', 'PAY-201', 'PAY-202', 'PAY-203', 'PAY-142'],
      from: 'Home',
      returnTo: '/w/acme',
    });
  });

  it('opens a task on click and selects with Shift or ⌘ clicks', async () => {
    const user = userEvent.setup();
    renderHome();
    await screen.findByText('Idempotency keys for payouts');
    await openGroup(user, /^Mentions/);
    await openGroup(user, /^Blocked/);
    await user.keyboard('{Meta>}');
    await user.click(row('PAY-142'));
    await user.keyboard('{/Meta}');
    expect(row('PAY-142')).toHaveAttribute('data-selected', 'true');
    await user.click(row('WEB-193'));
    expect(await screen.findByText('task page WEB-193')).toBeInTheDocument();
  });

  it('reads the filter from the URL, sends it, and clears it from the chips', async () => {
    const user = userEvent.setup();
    const { router } = renderHome('/w/acme?project=PAY&label=backend&priority=high');
    await screen.findByText('Idempotency keys for payouts');
    expect(api.current?.calls[0]).toEqual({
      tab: 'mine',
      project: ['PAY'],
      label: ['backend'],
      priority: ['high'],
    });
    const chips = screen.getByRole('toolbar', { name: 'Filters' });
    expect(
      await within(chips).findByRole('button', { name: 'Project is Payments. Change' }),
    ).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: 'Labels is backend. Change' })).toBeInTheDocument();
    expect(within(chips).getByRole('button', { name: 'Priority is High. Change' })).toBeInTheDocument();
    await user.click(within(chips).getByRole('button', { name: 'Remove the project filter' }));
    await waitFor(() => expect(router.state.location.search).toEqual({ label: 'backend', priority: 'high' }));
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Filters' })).getByRole('button', { name: 'Clear' }),
    );
    await waitFor(() => expect(router.state.location.search).toEqual({}));
    expect(screen.queryByRole('toolbar', { name: 'Filters' })).toBeNull();
  });

  describe('M7 groups', () => {
    beforeEach(() => {
      // Only Date, and moving: timers stay real for React Query and user-event.
      vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
      vi.setSystemTime(TODAY);
      api.current = createFake({ m7: true });
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('shows Merged with open criteria and Check again on Mine, after review', async () => {
      const user = userEvent.setup();
      renderHome();
      await screen.findByText('Idempotency keys for payouts');
      expect(screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent)).toEqual([
        'Needs your review1Agents and teammates asked you to look',
        'Merged with open criteria1Done through a merge. Check the criteria, waive them or reopen the task.',
        'Check again1The day you set has come.',
        'Mentions1Unanswered',
        'Blocked1Your tasks waiting on another task',
        'Assigned to you34By priority, then due date',
      ]);
      await openGroup(user, /^Merged with open criteria/);
      await openGroup(user, /^Check again/);
      expect(row('PAY-150')).toHaveTextContent('Merged with 2 open criteria');
      expect(row('PAY-150')).toHaveTextContent('1 d');
      expect(row('PAY-131')).toHaveTextContent('Check again: today');
      // The reason the person wrote shows on hover.
      expect(
        row('PAY-131').querySelector('[title="The bank issues the new certificate on Nov 1."]'),
      ).not.toBeNull();
      // The check-again chip is a reminder, never the overdue colour.
      expect(row('PAY-131').querySelector('[data-state="ready"]')).not.toBeNull();
      // J walks the open groups in their order.
      await user.keyboard('jj');
      await waitFor(() => expect(row('PAY-150')).toHaveAttribute('data-focused', 'true'));
      await user.keyboard('j');
      await waitFor(() => expect(row('PAY-131')).toHaveAttribute('data-focused', 'true'));
    });

    it('shows Merged with open criteria on Everyone, with open items', async () => {
      const user = userEvent.setup();
      renderHome('/w/acme?tab=everyone');
      await screen.findByText('Idempotency keys for payouts');
      expect(
        screen.getByRole('heading', {
          level: 2,
          name: 'Merged with open criteria2Done through a merge, with criteria still open.',
        }),
      ).toBeInTheDocument();
      expect(screen.queryByRole('heading', { level: 2, name: /^Check again/ })).toBeNull();
      await openGroup(user, /^Merged with open criteria/);
      expect(row('WEB-31')).toHaveTextContent('Merged with 3 open items');
      expect(row('PAY-150')).toHaveTextContent('Merged with 2 open criteria');
    });
  });

  describe('M10 "Status out of date"', () => {
    const titles = () =>
      screen.getAllByRole('heading', { level: 2 }).map((heading) => heading.textContent ?? '');
    const pill = (key: string) => row(key).querySelector('[data-row-pill]')?.textContent;

    it('sits before Assigned on Mine, collapsed, with the reason as the pill', async () => {
      api.current = createFake({ drift: 4 });
      const user = userEvent.setup();
      renderHome();
      await screen.findByText('Idempotency keys for payouts');
      expect(titles()).toEqual([
        'Needs your review1Agents and teammates asked you to look',
        'Mentions1Unanswered',
        'Blocked1Your tasks waiting on another task',
        "Status out of date4Your tasks and your agents'",
        'Assigned to you34By priority, then due date',
      ]);
      expect(header(/^Status out of date/)).toHaveAttribute('aria-expanded', 'false');
      // A hint: the tab shows the server's count as it is.
      expect(screen.getByRole('tab', { name: /Mine/ })).toHaveTextContent('Mine3');
      await openGroup(user, /^Status out of date/);
      expect(pill('PAY-160')).toBe('All items settled');
      expect(pill('PAY-161')).toBe('Started, still Todo');
      expect(pill('WEB-41')).toBe('Started, still Backlog');
      expect(pill('WEB-42')).toBe('Quiet for 12 days');
      // The age counts from the same day as the pill, not from the update 20 days ago.
      expect(row('WEB-42')).toHaveTextContent('1 w');
      for (const key of ['PAY-160', 'PAY-161', 'WEB-41', 'WEB-42']) {
        expect(row(key).querySelectorAll('[data-row-pill], [data-due]')).toHaveLength(1);
      }
    });

    it('comes last on Everyone', async () => {
      api.current = createFake({ drift: 4 });
      const user = userEvent.setup();
      renderHome('/w/acme?tab=everyone');
      await screen.findByText('Idempotency keys for payouts');
      expect(titles()).toEqual(['Needs review1In 1 project', 'Blocked1', 'Status out of date4']);
      expect(screen.getByRole('tab', { name: /Everyone/ })).toHaveTextContent('Everyone2');
      await openGroup(user, /^Status out of date/);
      expect(pill('WEB-42')).toBe('Quiet for 12 days');
      expect(row('WEB-42')).toHaveTextContent('claude-dev · 1 w');
    });

    it('shows five rows, then "Show N more", and stays open on the next visit', async () => {
      api.current = createFake({ drift: 9 });
      const user = userEvent.setup();
      const first = renderHome();
      await screen.findByText('Idempotency keys for payouts');
      await user.click(header(/^Needs your review/));
      await openGroup(user, /^Status out of date/);
      expect(document.querySelectorAll('[data-task-key]')).toHaveLength(5);
      await user.click(screen.getByRole('button', { name: 'Show 4 more' }));
      expect(document.querySelectorAll('[data-task-key]')).toHaveLength(9);
      first.unmount();
      renderHome();
      expect(await screen.findByText('Refund receipts by email')).toBeInTheDocument();
      expect(header(/^Status out of date/)).toHaveAttribute('aria-expanded', 'true');
    });

    it('shows on Mine instead of All clear when nothing else waits, and is found by the search', async () => {
      api.current = createFake({ clear: true, drift: 4 });
      const user = userEvent.setup();
      renderHome();
      // The first group with rows, so it starts open.
      expect(await screen.findByText('Refund receipts by email')).toBeInTheDocument();
      expect(screen.queryByRole('heading', { name: 'All clear' })).toBeNull();
      expect(screen.getByRole('tab', { name: /Mine/ })).toHaveTextContent(/^Mine$/);
      await user.type(screen.getByRole('searchbox', { name: 'Search Home' }), 'cookie');
      expect(screen.queryByText('Refund receipts by email')).toBeNull();
      expect(row('WEB-41')).toBeInTheDocument();
    });
  });

  it('opens every group and shows every match while the page search has text', async () => {
    const user = userEvent.setup();
    renderHome();
    await screen.findByText('Idempotency keys for payouts');
    await user.type(screen.getByRole('searchbox', { name: 'Search Home' }), 'offline');
    expect(screen.queryByText('Idempotency keys for payouts')).toBeNull();
    expect(row('WEB-193')).toBeInTheDocument();
  });
});

describe('Home, usage events', () => {
  it('records tabs, groups and the keys, opening a row from the keyboard once', async () => {
    api.current = createFake({ reviews: 7 });
    const user = userEvent.setup();
    renderHome();
    await screen.findByText('Idempotency keys for payouts');
    const events = recordUsage();
    await user.click(screen.getByRole('button', { name: 'Show 3 more' }));
    await user.click(header(/^Mentions/));
    await user.click(screen.getByRole('tab', { name: /Everyone/ }));
    await screen.findByRole('heading', { level: 2, name: /^Needs review/ });
    await user.click(screen.getByRole('tab', { name: /Mine/ }));
    await screen.findByRole('heading', { level: 2, name: /^Needs your review/ });
    await user.keyboard('j');
    await waitFor(() => expect(row('PAY-120')).toHaveFocus());
    await user.keyboard('{Enter}');
    await screen.findByText('task page PAY-120');
    expect(events).toEqual([
      ['home.group.more', 'review'],
      ['home.group.toggle', 'mentions'],
      ['home.tab', 'everyone'],
      ['home.tab', 'mine'],
      ['shortcut', 'J'],
      ['shortcut', '↵'],
      ['task.open', 'page'],
    ]);
  });

  it("records the search and the filter's field, never the text or the value", async () => {
    const user = userEvent.setup();
    renderHome('/w/acme?project=PAY');
    await screen.findByText('Idempotency keys for payouts');
    const events = recordUsage();
    await user.type(screen.getByRole('searchbox', { name: 'Search Home' }), 'payouts');
    await user.click(
      within(screen.getByRole('toolbar', { name: 'Filters' })).getByRole('button', {
        name: 'Remove the project filter',
      }),
    );
    expect(events).toEqual([
      ['tasks.search', null],
      ['tasks.filter.clear', 'project'],
    ]);
  });
});
