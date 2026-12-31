import { useQuery } from '@tanstack/react-query';
import { useNavigate, useRouterState } from '@tanstack/react-router';
import type { Home, HomeGroupKey, HomeItem, HomeTab } from '@zamu/contracts';
import { type MouseEvent, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { togglePeek, usePeek } from '~/features/peek/store';
import { useOptionalNewProject } from '~/features/shell/new-project';
import { usePageSearchRef } from '~/features/shell/page-search';
import { useOptionalQuickCreate } from '~/features/shell/quick-create';
import { useTaskFieldKeys } from '~/features/task-fields';
import { useNow } from '~/features/tasks/clock';
import { describeError } from '~/features/tasks/errors';
import { meQuery, projectsQuery } from '~/features/tasks/queries';
import { track } from '~/features/usage/track';
import { FilterButton, rememberTaskNavigation, type TaskFilter, useTaskSelection } from '~/features/views';
import { NewWorkspaceStart } from '~/features/workspaces/NewWorkspaceStart';
import { useApi, useWorkspaceId, useWorkspaceSlug } from '~/lib/workspace';
import {
  Banner,
  Button,
  CheckGlyph,
  EmptyState,
  Kbd,
  SearchField,
  SkeletonRows,
  Tab,
  TabList,
  TabPanel,
  Tabs,
  useHotkeys,
} from '~/ui';
import { AgentCards } from './AgentCards';
import { Deadlines } from './Deadlines';
import { HomeFilterChips, useFilterWanted, useHomeFilterFields } from './filters';
import { groupHint, groupTitle } from './format';
import { GroupHeader, HomeRow, MoreLine, OlderLine } from './HomeRow';
import { useOpenGroups } from './open-groups';
import { homeQuery } from './queries';
import {
  type HomeFilter,
  type HomeSearch,
  hasHomeFilter,
  homeFilterOf,
  homeFilterSearch,
  homeInput,
  homeTabOf,
} from './search';

// Home (/, frames 099–106, simplified in .agent/design/home-calm): what needs the viewer, grouped by
// why, across every project. One header line: Home, the tabs Mine (default), Everyone and Agents
// with their counts, Filter, Search and New task. The deadlines strip on Mine and Everyone; groups of
// Home rows, each task once. Only the first group with rows starts open, and each shows five rows
// before "Show N more"; the person's opened and collapsed groups are remembered (open-groups.ts).
// Reviews older than a week (the reviewOlder group) sit behind "Older than a week" at the end of
// Needs review. "Status out of date" (the drift group: before Assigned on Mine, last on Everyone) is a
// hint: no tab count includes it. Agent cards and "Waiting on a person" on Agents; "All clear" when
// nothing waits; the first steps (a project, an agent) while the workspace has no projects. Tab and
// filter live in the URL (?tab=everyone&project=PAY&label=backend); a page search opens every group
// and shows every match.
//
// Keys (shortcuts.md "Lists and boards", "A selected or open task"): J / K and ↓ / ↑ move the focus,
// X selects, Shift+↓ / ↑ extend, ⌘A selects all, Space peeks, Enter opens the task view, and S, P, A,
// I, L, Shift+D … act on the focused or selected tasks.

export interface HomeScreenProps {
  search: HomeSearch;
}

const TABS: readonly { id: HomeTab; label: string }[] = [
  { id: 'mine', label: 'Mine' },
  { id: 'everyone', label: 'Everyone' },
  { id: 'agents', label: 'Agents' },
];

const VIEW_NAME = 'Home';

/** Rows a group shows before "Show N more". */
export const HOME_ROWS_SHOWN = 5;

/** The task last opened from Home: focused again when the person comes back (Esc in the task view). */
let returnFocus: string | null = null;

/** Groups opened past five rows, per workspace and tab: kept while the person visits a task. */
const shownAll = new Map<string, ReadonlySet<string>>();

/** Test helper. */
export function resetHomeShownAllForTests() {
  shownAll.clear();
  returnFocus = null;
}

function matchesText(item: HomeItem, text: string): boolean {
  const needle = text.trim().toLowerCase();
  if (!needle) return true;
  return item.task.key.toLowerCase().includes(needle) || item.task.title.toLowerCase().includes(needle);
}

/** One header on the page: a group, or Needs review with its older reviews. */
interface SectionView {
  /** The header's group: review for Needs review even when only older reviews wait. */
  key: HomeGroupKey;
  /** The group the main rows come from (reviewOlder when no recent review waits). */
  rowGroup: HomeGroupKey;
  /** Every task of the section, both parts. */
  total: number;
  /** The main rows that match the page search, and the main group's uncapped total. */
  items: HomeItem[];
  itemsTotal: number;
  /** Needs review's "Older than a week" part, when older reviews wait. */
  older: { items: HomeItem[]; total: number } | null;
}

/** The rows a section part shows, and how many "Show N more" opens. */
function partRows(items: HomeItem[], all: boolean) {
  const rows = all ? items : items.slice(0, HOME_ROWS_SHOWN);
  return { rows, hidden: items.length - Math.min(items.length, HOME_ROWS_SHOWN) };
}

export function HomeScreen({ search }: HomeScreenProps) {
  const workspaceId = useWorkspaceId();
  const api = useApi();
  const navigate = useNavigate();
  const quickCreate = useOptionalQuickCreate();
  const href = useRouterState({ select: (state) => state.location.href });
  const tab = homeTabOf(search);
  // biome-ignore lint/correctness/useExhaustiveDependencies: the filter is these three params.
  const filter = useMemo(
    () => homeFilterOf(search as Record<string, unknown>),
    [search.project, search.label, search.priority],
  );
  const filtered = hasHomeFilter(filter);
  const input = useMemo(() => homeInput(tab, filter), [tab, filter]);
  const query = useQuery(homeQuery(api, input));
  const data: Home | undefined = query.data?.tab === tab ? query.data : undefined;
  const me = useQuery(meQuery(api)).data;
  const workspaceName = me?.workspace.name ?? 'the workspace';
  const workspace = useWorkspaceSlug();
  const now = useNow();
  // A workspace without projects (a new one) shows its first steps instead of an empty Home.
  const noProjects = useQuery(projectsQuery(api)).data?.items.length === 0;
  const newProject = useOptionalNewProject();
  const isAdmin = me?.role === 'owner' || me?.role === 'admin';

  // ---- URL ------------------------------------------------------------------------------------------
  const setTab = (next: HomeTab) =>
    navigate({
      to: '/w/$workspace',
      params: { workspace },
      search: { ...search, tab: next === 'mine' ? undefined : next },
      replace: true,
    });
  const setFilter = (next: HomeFilter) =>
    navigate({
      to: '/w/$workspace',
      params: { workspace },
      search: { ...(search.tab ? { tab: search.tab } : {}), ...homeFilterSearch(next) },
      replace: true,
    });

  // ---- Rows -----------------------------------------------------------------------------------------
  const [text, setText] = useState('');
  const searching = text.trim() !== '';
  const [overrides, setOpen] = useOpenGroups(tab);
  const shownKey = `${workspaceId}:${tab}`;
  const [shown, setShown] = useState<ReadonlySet<string>>(() => shownAll.get(shownKey) ?? new Set());
  const [showAssigned, setShowAssigned] = useState(false);
  const [lastTab, setLastTab] = useState(tab);
  if (lastTab !== tab) {
    setLastTab(tab);
    setShowAssigned(false);
    setShown(shownAll.get(shownKey) ?? new Set());
  }

  const assigned = data?.groups.find((group) => group.key === 'assigned');
  // counts.mine leaves the drift group out, and All clear would hide its rows.
  const drifting = data?.groups.some((group) => group.key === 'drift' && group.total > 0) ?? false;
  const isClear =
    data !== undefined &&
    !filtered &&
    (tab === 'mine'
      ? data.counts.mine === 0 && !drifting && !showAssigned
      : tab === 'everyone'
        ? data.groups.every((group) => group.total === 0)
        : false);

  const sections = useMemo<SectionView[]>(() => {
    if (!data || isClear) return [];
    const byKey = new Map(data.groups.map((group) => [group.key, group]));
    const views: SectionView[] = [];
    for (const group of data.groups) {
      if (group.key === 'reviewOlder') continue;
      let main = group;
      let older = group.key === 'review' ? byKey.get('reviewOlder') : undefined;
      // With no recent review, the older ones show as Needs review's own rows.
      if (older && main.total === 0) {
        main = older;
        older = undefined;
      }
      const total = main.total + (older?.total ?? 0);
      if (total === 0) continue;
      const items = main.items.filter((item) => matchesText(item, text));
      const olderItems = older?.items.filter((item) => matchesText(item, text)) ?? [];
      if (searching && items.length + olderItems.length === 0) continue;
      views.push({
        key: group.key,
        rowGroup: main.key,
        total,
        items,
        itemsTotal: main.total,
        older: older && older.total > 0 ? { items: olderItems, total: older.total } : null,
      });
    }
    return views;
  }, [data, isClear, text, searching]);

  // The first group with rows starts open; the person's choices win after that.
  const firstKey = sections[0]?.key;
  const isOpen = useCallback(
    (key: HomeGroupKey) =>
      searching || (showAssigned && key === 'assigned') || (overrides[key] ?? key === firstKey),
    [searching, showAssigned, overrides, firstKey],
  );
  const olderOpen = searching || (overrides.reviewOlder ?? false);
  const showsAll = useCallback((part: string) => searching || shown.has(part), [searching, shown]);
  const toggleShown = (part: HomeGroupKey) => {
    track('home.group.more', part);
    const next = new Set(shown);
    if (next.has(part)) next.delete(part);
    else next.add(part);
    shownAll.set(shownKey, next);
    setShown(next);
  };

  // The rows on screen, in order: J / K, ⌘A and the task view's list walk these.
  const items = useMemo(
    () =>
      sections.flatMap((view) => {
        if (!isOpen(view.key)) return [];
        const main = partRows(view.items, showsAll(view.key)).rows;
        const older = view.older && olderOpen ? partRows(view.older.items, showsAll('reviewOlder')).rows : [];
        return [...main, ...older];
      }),
    [sections, isOpen, showsAll, olderOpen],
  );
  const keys = useMemo(() => items.map((item) => item.task.key), [items]);
  const itemByKey = useMemo(() => new Map(items.map((item) => [item.task.key, item])), [items]);
  const allItems = useMemo(
    () => sections.flatMap((view) => [...view.items, ...(view.older?.items ?? [])]),
    [sections],
  );

  // ---- Focus and selection -------------------------------------------------------------------------
  const listRef = useRef<HTMLDivElement>(null);
  const anchorRef = useRef<Element | null>(null);
  const peek = usePeek();
  const peekHere = peek?.from === VIEW_NAME;
  const rowOf = (key: string) =>
    listRef.current?.querySelector<HTMLElement>(`[data-task-key="${CSS.escape(key)}"]`) ?? null;
  const selection = useTaskSelection(keys, {
    view: VIEW_NAME,
    hotkeys: !peekHere,
    initialFocus: returnFocus,
    onFocusChange: (key) => {
      if (!key) return;
      const show = () => {
        const row = rowOf(key);
        if (!row) return false;
        row.scrollIntoView?.({ block: 'nearest' });
        if (document.activeElement !== row && !isTyping()) row.focus({ preventScroll: true });
        return true;
      };
      if (!show()) requestAnimationFrame(show);
    },
  });
  useEffect(() => {
    returnFocus = null;
  }, []);

  const targets = useMemo(
    () =>
      selection.targetKeys.flatMap((key) => {
        const item = itemByKey.get(key);
        return item ? [item.task] : [];
      }),
    [selection.targetKeys, itemByKey],
  );
  const fieldKeys = useTaskFieldKeys({ targets, enabled: !peekHere, anchors: anchorRef });

  const openTask = useCallback(
    (key: string) => {
      const item = itemByKey.get(key);
      if (!item) return;
      returnFocus = key;
      rememberTaskNavigation(workspaceId, { keys, from: VIEW_NAME, returnTo: href }, key);
      void navigate({
        to: '/w/$workspace/p/$projectKey/$taskKey',
        params: { workspace, projectKey: item.task.project.key, taskKey: key },
      });
    },
    [itemByKey, keys, href, navigate, workspace, workspaceId],
  );

  const focusedKey =
    selection.focusedKey && itemByKey.has(selection.focusedKey) ? selection.focusedKey : null;
  useHotkeys({
    Space: {
      enabled: focusedKey != null,
      preventDefault: false,
      handler: (event) => {
        // A focused button (a group header, "Show N more", "Older than a week") keeps its own Space.
        if (!focusedKey || (event.target instanceof Element && event.target.closest('button'))) return;
        event.preventDefault();
        togglePeek({
          key: focusedKey,
          keys,
          from: VIEW_NAME,
          onMove: (key) => selection.focus(key),
        });
      },
    },
    Enter: {
      enabled: focusedKey != null && !peekHere,
      // From the page or a focused row; buttons and fields keep their own Enter.
      when: ({ target }) =>
        target === document.body ||
        target === document.documentElement ||
        (target instanceof HTMLElement && target.dataset.taskKey != null),
      handler: ({ target }) => {
        const key = (target instanceof HTMLElement && target.dataset.taskKey) || focusedKey;
        if (key) openTask(key);
      },
    },
  });

  const onRowClick = (key: string) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (event.button !== 0) return;
    event.preventDefault();
    if (selection.handleClick(key, event)) return;
    openTask(key);
  };

  const toggleGroup = (key: HomeGroupKey, open = isOpen(key)) => {
    track('home.group.toggle', key);
    setOpen(key, !open);
  };

  // ---- Header ---------------------------------------------------------------------------------------
  const [filterWanted, wantFilter] = useFilterWanted();
  const fields = useHomeFilterFields(filter, allItems, filterWanted);
  const searchRef = usePageSearchRef();
  const counts = query.data?.counts;

  const loadError = data === undefined && query.isError ? describeError(query.error) : null;
  const isLoading = data === undefined && !loadError;

  return (
    <>
      <Tabs
        usage="home.tab"
        selectedKey={tab}
        onSelectionChange={(key) => setTab(key as HomeTab)}
        className="h-dvh min-w-0 flex-1 bg-bg text-fg"
      >
        <header
          data-view-header
          className="relative z-3 flex h-13 shrink-0 items-center gap-2 border-b border-line-soft pr-3.5 pl-4.5"
        >
          <h1 className="m-0 mr-3.5 font-serif text-xl font-medium">Home</h1>
          <TabList aria-label="Home">
            {TABS.map((item) => (
              <Tab key={item.id} id={item.id} count={counts ? counts[item.id] || undefined : undefined}>
                {item.label}
              </Tab>
            ))}
          </TabList>
          <span className="ml-1.5 inline-flex" onPointerDownCapture={wantFilter} onFocusCapture={wantFilter}>
            <FilterButton
              fields={fields}
              filter={filter as TaskFilter}
              onChange={(next) => setFilter(next as HomeFilter)}
            />
          </span>
          <span className="min-w-2 flex-1" />
          <SearchField
            width={200}
            value={text}
            onChange={(value) => {
              // Once per search, never the text.
              if (value.trim() && !text.trim()) track('tasks.search');
              setText(value);
            }}
            inputRef={searchRef}
            aria-label="Search Home"
            onKeyDown={(event) => {
              if (event.key === 'Enter' || event.key === 'ArrowDown') {
                event.preventDefault();
                const first = keys[0];
                if (first) {
                  selection.focus(first);
                  rowOf(first)?.focus();
                }
              } else {
                event.continuePropagation();
              }
            }}
          />
          <Button
            kbd="C"
            onPress={() => quickCreate?.open(undefined, { pickProject: true })}
            aria-keyshortcuts="c"
          >
            New task
          </Button>
        </header>
        <HomeFilterChips fields={fields} filter={filter} onChange={setFilter} />
        <TabPanel id={tab} className="flex min-h-0 flex-1 flex-col overflow-y-auto">
          {tab !== 'agents' && data ? <Deadlines deadlines={data.deadlines} /> : null}
          {loadError ? (
            <div className="px-4.5 pt-4">
              <Banner
                action={
                  <Button
                    variant="secondary"
                    size="sm"
                    isPending={query.isFetching}
                    onPress={() => query.refetch()}
                  >
                    Try again
                  </Button>
                }
              >
                Couldn't load Home. {loadError.message}
              </Banner>
            </div>
          ) : isLoading ? (
            <SkeletonRows count={8} label="Loading Home" className="pt-4" />
          ) : noProjects ? (
            <NewWorkspaceStart
              workspaceName={workspaceName}
              onNewProject={newProject?.open}
              onNewFromBacklog={newProject?.openFromBacklog}
              onAddAgent={
                isAdmin
                  ? () => void navigate({ to: '/w/$workspace/settings/members', params: { workspace } })
                  : undefined
              }
            />
          ) : isClear ? (
            <AllClear
              tab={tab}
              workspace={workspaceName}
              assignedTotal={assigned?.total ?? 0}
              everyoneCount={counts?.everyone ?? 0}
              onShowAssigned={() => setShowAssigned(true)}
              onEveryone={() => {
                track('home.tab', 'everyone');
                setTab('everyone');
              }}
            />
          ) : (
            <div ref={listRef} className="flex flex-col pb-6">
              {tab === 'agents' && data ? <AgentCards agents={data.agents} now={now} /> : null}
              {tab === 'agents' && data && data.agents.length === 0 && sections.length === 0 ? (
                <EmptyState
                  align="center"
                  title="No agents yet"
                  text="Add an agent in workspace settings, Members. Its work and its questions show here."
                  action={
                    <Button
                      variant="secondary"
                      onPress={() =>
                        void navigate({ to: '/w/$workspace/settings/members', params: { workspace } })
                      }
                    >
                      Open Members
                    </Button>
                  }
                />
              ) : null}
              {sections.map((view) => {
                const open = isOpen(view.key);
                const headerId = `home-group-${view.key}`;
                const renderRows = (list: HomeItem[], group: HomeGroupKey) =>
                  list.map((item) => {
                    const key = item.task.key;
                    const focused = key === focusedKey;
                    return (
                      <li key={key}>
                        <HomeRow
                          item={item}
                          tab={tab}
                          group={group}
                          now={now}
                          focused={focused}
                          selected={selection.isSelected(key)}
                          rowRef={
                            focused
                              ? (node) => {
                                  anchorRef.current = node;
                                }
                              : undefined
                          }
                          onFocus={() => selection.focus(key)}
                          onClick={onRowClick(key)}
                        />
                      </li>
                    );
                  });
                const main = partRows(view.items, showsAll(view.key));
                const older = view.older ? partRows(view.older.items, showsAll('reviewOlder')) : null;
                return (
                  <section key={view.key} aria-labelledby={headerId}>
                    <GroupHeader
                      id={headerId}
                      title={groupTitle(view.key, tab)}
                      count={searching ? view.items.length + (view.older?.items.length ?? 0) : view.total}
                      hint={groupHint(
                        { key: view.key, items: [...view.items, ...(view.older?.items ?? [])] },
                        tab,
                      )}
                      expanded={open}
                      onToggle={() => toggleGroup(view.key)}
                    />
                    {open ? (
                      <>
                        <ul aria-labelledby={headerId} className="m-0 list-none p-0">
                          {renderRows(main.rows, view.rowGroup)}
                        </ul>
                        <Rest
                          shown={main.rows.length}
                          loaded={view.items.length}
                          total={view.itemsTotal}
                          searching={searching}
                        />
                        {main.hidden > 0 && !searching ? (
                          <MoreLine
                            hidden={main.hidden}
                            expanded={showsAll(view.key)}
                            onToggle={() => toggleShown(view.key)}
                          />
                        ) : null}
                        {view.older && older ? (
                          <>
                            <OlderLine
                              id={`${headerId}-older`}
                              count={searching ? view.older.items.length : view.older.total}
                              expanded={olderOpen}
                              onToggle={() => toggleGroup('reviewOlder', olderOpen)}
                            />
                            {olderOpen ? (
                              <>
                                <ul aria-labelledby={`${headerId}-older`} className="m-0 list-none p-0">
                                  {renderRows(older.rows, 'reviewOlder')}
                                </ul>
                                <Rest
                                  shown={older.rows.length}
                                  loaded={view.older.items.length}
                                  total={view.older.total}
                                  searching={searching}
                                />
                                {older.hidden > 0 && !searching ? (
                                  <MoreLine
                                    hidden={older.hidden}
                                    expanded={showsAll('reviewOlder')}
                                    onToggle={() => toggleShown('reviewOlder')}
                                  />
                                ) : null}
                              </>
                            ) : null}
                          </>
                        ) : null}
                      </>
                    ) : null}
                  </section>
                );
              })}
              {data && sections.length === 0 && (filtered || searching) ? (
                <EmptyState
                  align="center"
                  title="Nothing matches"
                  text={
                    text.trim()
                      ? `No task here matches “${text.trim()}”.`
                      : 'No task here matches these filters.'
                  }
                  action={
                    <Button
                      variant="secondary"
                      onPress={() => {
                        setText('');
                        if (filtered) {
                          track('tasks.filter.clear', 'all');
                          void setFilter({});
                        }
                      }}
                    >
                      Clear {text.trim() && !filtered ? 'search' : 'filters'}
                    </Button>
                  }
                />
              ) : null}
            </div>
          )}
        </TabPanel>
      </Tabs>
      {/* Outside Tabs: React Aria collections inside <Tabs> confuse the pickers' menus. */}
      {fieldKeys.pickers}
    </>
  );
}

/**
 * Past the server's 50 rows: "Showing 50 of 80. Filter by project or label to see the rest." Shows
 * once every loaded row of the part is on screen.
 */
function Rest({
  shown,
  loaded,
  total,
  searching,
}: {
  shown: number;
  loaded: number;
  total: number;
  searching: boolean;
}) {
  if (searching || shown < loaded || total <= loaded) return null;
  return (
    <p className="m-0 flex h-9 items-center pl-8.5 text-sm text-fg-3">
      Showing {loaded} of {total}. Filter by project or label to see the rest.
    </p>
  );
}

function isTyping(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
}

interface AllClearProps {
  tab: HomeTab;
  workspace: string;
  assignedTotal: number;
  everyoneCount: number;
  onShowAssigned: () => void;
  onEveryone: () => void;
}

/** Frame 102: nothing waits on the viewer (or, on Everyone, on anyone). */
function AllClear({
  tab,
  workspace,
  assignedTotal,
  everyoneCount,
  onShowAssigned,
  onEveryone,
}: AllClearProps) {
  const mine = tab === 'mine';
  const onTrack =
    assignedTotal === 0
      ? ''
      : assignedTotal === 1
        ? ' Your 1 assigned task is on track.'
        : ` Your ${assignedTotal} assigned tasks are on track.`;
  return (
    <div className="flex flex-1 flex-col items-center justify-center pb-16">
      <span aria-hidden className="grid size-11 place-items-center rounded-full bg-ok-soft text-ok">
        <CheckGlyph className="size-4" />
      </span>
      <EmptyState
        align="center"
        size="lg"
        className="pt-2.5"
        title="All clear"
        text={
          mine
            ? `Nothing waits on you: no reviews, mentions, blocked or overdue work.${onTrack}`
            : `Nothing needs attention across ${workspace}: no reviews, blocked, overdue or due work this week.`
        }
        action={
          mine ? (
            <>
              {assignedTotal > 0 ? (
                <Button variant="secondary" onPress={onShowAssigned}>
                  See assigned tasks
                </Button>
              ) : null}
              <Button variant="secondary" onPress={onEveryone}>
                Everyone
                {everyoneCount > 0 ? <Kbd aria-hidden>{everyoneCount}</Kbd> : null}
              </Button>
            </>
          ) : null
        }
      />
    </div>
  );
}
