import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { type InboxTab, type Member, type Notification, taskWebPath } from '@zamu/contracts';
import { type MouseEvent, type ReactNode, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { type PeekNotification, setPeekNotification, togglePeek, usePeek } from '~/features/peek/store';
import { inboxHref } from '~/features/shell/paths';
import { showFieldToast, useTaskFieldKeys } from '~/features/task-fields';
import { useNow } from '~/features/tasks/clock';
import { describeError } from '~/features/tasks/errors';
import { membersQuery, meQuery, taskQuery } from '~/features/tasks/queries';
import { track } from '~/features/usage/track';
import { rememberTaskNavigation } from '~/features/views';
import { useApi, useWorkspaceId, useWorkspaceSlug } from '~/lib/workspace';
import {
  Banner,
  Button,
  CheckAgainChip,
  EmptyState,
  GearGlyph,
  InboxDayHeader,
  InboxGlyph,
  InboxTabs,
  localToday,
  NotificationRow,
  type NotificationRowProps,
  NotificationRowSkeleton,
  Skeleton,
  useHotkeys,
} from '~/ui';
import {
  DAY_TITLES,
  foldNotifications,
  type InboxRow,
  openSearch,
  sectionsOf,
  sourceText,
  taskKeysOf,
  timeText,
  unreadIdsOf,
} from './model';
import { INBOX_PAGE_SIZE, inboxFeedQuery, useInboxCount, useInboxMarks } from './queries';
import { inboxSearchFor } from './search';

// The Inbox (/w/<slug>/inbox, M9 frames 009–028): the viewer's notifications, Unread or All (V switches),
// under Today, Yesterday and Earlier once the browser's clock is known. Mentions of one person on one
// task within 30 minutes fold into one row (→ opens it, ← closes it). J / K move, ↵ opens the task
// (?n= marks the notification read there; a mention lands on its comment), Space peeks, U marks the
// focused row read or unread, ⇧U marks all read with Undo (⌘Z), and the task keys (S, A, P, …) act on
// the focused row's task. Rows marked read here stay in Unread until the page reloads or the tab
// changes, so the focus never jumps; mark all read empties it. 50 rows a page, "Load 50 more" after.
// The peek from here carries the notification behind its task (frames 016, 019): U in the peek marks it,
// and ↵ there opens the same address as the row.

export interface InboxScreenProps {
  tab: InboxTab;
}

const VIEW_NAME = 'Inbox';

/** The row last opened from the Inbox: focused again when the person comes back (Esc on the task). */
let returnFocus: string | null = null;

/** Tests: forget the row to focus on return. */
export function resetInboxFocusForTests() {
  returnFocus = null;
}

export function InboxScreen({ tab }: InboxScreenProps) {
  const api = useApi();
  const navigate = useNavigate();
  const workspace = useWorkspaceSlug();
  const workspaceId = useWorkspaceId();
  const now = useNow();
  const me = useQuery(meQuery(api)).data;
  const members = useQuery(membersQuery(api)).data?.items;
  const feed = useInfiniteQuery(inboxFeedQuery(api, tab));
  const count = useInboxCount();
  const marks = useInboxMarks();

  // ---- Rows -------------------------------------------------------------------------------------------
  // Rows marked read during this visit, kept in Unread so the list holds still.
  const [kept, setKept] = useState<ReadonlySet<string>>(() => new Set());
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(() => new Set());
  const [lastTab, setLastTab] = useState(tab);
  if (lastTab !== tab) {
    setLastTab(tab);
    setKept(new Set());
  }
  const items = useMemo(() => feed.data?.pages.flatMap((page) => page.items) ?? [], [feed.data]);
  const visible = useMemo(
    () => (tab === 'unread' ? items.filter((item) => item.readAt == null || kept.has(item.id)) : items),
    [items, tab, kept],
  );
  const rows = useMemo(() => foldNotifications(visible), [visible]);
  const rowById = useMemo(() => new Map(rows.map((row) => [row.id, row])), [rows]);
  const taskKeys = useMemo(() => taskKeysOf(rows), [rows]);
  const loaded = feed.data !== undefined;
  // Unread with nothing left: has there ever been anything? The All feed's first page answers.
  const probe = useInfiniteQuery({
    ...inboxFeedQuery(api, 'all'),
    enabled: tab === 'unread' && loaded && items.length === 0,
  });
  const never =
    loaded &&
    rows.length === 0 &&
    (tab === 'all' || (probe.data !== undefined && probe.data.pages[0]?.items.length === 0));

  // New notifications raise the count on the app-wide poll: fetch the feed again. Rises the page caused
  // itself (U on a read row, Undo) don't.
  const ownRise = useRef(false);
  const lastCount = useRef(count);
  useEffect(() => {
    const before = lastCount.current;
    lastCount.current = count;
    if (count == null || before == null || count <= before) return;
    if (ownRise.current) {
      ownRise.current = false;
      return;
    }
    void feed.refetch();
  }, [count, feed]);

  // ---- Focus --------------------------------------------------------------------------------------------
  const [focusedId, setFocusedId] = useState<string | null>(returnFocus);
  const focusedRow = focusedId ? rowById.get(focusedId) : undefined;
  const elements = useRef(new Map<string, HTMLElement>());
  const anchorRef = useRef<Element | null>(null);
  const peek = usePeek();
  const peekHere = peek?.from === VIEW_NAME;

  const showRow = useCallback((id: string) => {
    const element = elements.current.get(id);
    if (!element) return false;
    element.scrollIntoView?.({ block: 'nearest' });
    if (document.activeElement !== element && !isTyping()) element.focus({ preventScroll: true });
    return true;
  }, []);

  const focusRow = useCallback(
    (id: string | null) => {
      setFocusedId(id);
      if (id && !showRow(id)) requestAnimationFrame(() => showRow(id));
    },
    [showRow],
  );

  // Back from a task opened here: focus its row again, or the one now in its place.
  const returned = useRef(returnFocus);
  useEffect(() => {
    const id = returned.current;
    if (!id || rows.length === 0) return;
    returned.current = null;
    returnFocus = null;
    focusRow(rowById.has(id) ? id : (rows[0]?.id ?? null));
  }, [rows, rowById, focusRow]);

  const move = (delta: 1 | -1) => {
    if (rows.length === 0) return;
    const index = focusedId ? rows.findIndex((row) => row.id === focusedId) : -1;
    const next =
      index < 0 ? (delta > 0 ? 0 : rows.length - 1) : Math.min(rows.length - 1, Math.max(0, index + delta));
    const row = rows[next];
    if (row) focusRow(row.id);
  };

  // ---- Actions -----------------------------------------------------------------------------------------
  const setTab = (next: InboxTab) => {
    if (next === tab) return;
    track('inbox.filter', next);
    void navigate({
      to: '/w/$workspace/inbox',
      params: { workspace },
      search: inboxSearchFor(next),
      replace: true,
    });
  };

  const openRow = (row: InboxRow) => {
    const task = row.head.task;
    track('inbox.action', 'open');
    returnFocus = row.id;
    rememberTaskNavigation(
      workspaceId,
      { keys: taskKeys, from: VIEW_NAME, returnTo: inboxHref(workspace) },
      task.key,
    );
    void navigate({
      to: '/w/$workspace/p/$projectKey/$taskKey',
      params: { workspace, projectKey: task.projectKey, taskKey: task.key },
      search: openSearch(row.head),
    });
  };

  const toggleRead = (row: InboxRow) => {
    track('inbox.action', row.unread ? 'read' : 'unread');
    if (row.unread) {
      const ids = unreadIdsOf([row]);
      setKept((previous) => new Set([...previous, ...ids]));
      void marks.markRead(ids).catch(() => undefined);
    } else {
      ownRise.current = true;
      void marks.markUnread(row.items.map((item) => item.id)).catch(() => undefined);
    }
  };

  const markAll = async () => {
    // Rows that arrived after the ones on screen were fetched stay unread.
    const before = new Date(feed.dataUpdatedAt || Date.now()).toISOString();
    try {
      const result = await marks.markAllRead(before);
      setKept(new Set());
      if (result.marked === 0) return;
      showFieldToast({
        text: `Marked ${result.marked} as read`,
        undo: () => {
          ownRise.current = true;
          void marks
            .markUnread(result.ids)
            .catch((error: unknown) =>
              showFieldToast({ text: `Couldn't undo. ${describeError(error).message}`, tone: 'error' }),
            );
        },
      });
    } catch (error) {
      showFieldToast({ text: `Couldn't mark them read. ${describeError(error).message}`, tone: 'error' });
    }
  };

  const setGroup = (id: string, open: boolean) =>
    setExpanded((previous) => {
      if (previous.has(id) === open) return previous;
      const next = new Set(previous);
      if (open) next.add(id);
      else next.delete(id);
      return next;
    });

  // ---- Peek --------------------------------------------------------------------------------------------
  // The peeked notification: the focused row when it shows the peeked task, else the first row that does
  // (where J / K in the peek put the focus). Its callbacks stay the same object, so the peek's state only
  // changes when the notification or its read state does.
  const peekedRef = useRef<InboxRow | undefined>(undefined);
  const toggleReadRef = useRef(toggleRead);
  toggleReadRef.current = toggleRead;
  const peekActions = useMemo(
    () => ({
      toggleRead: () => {
        const row = peekedRef.current;
        if (row) toggleReadRef.current(row);
      },
      onOpen: () => {
        returnFocus = peekedRef.current?.id ?? null;
      },
    }),
    [],
  );
  const peekNotification = useCallback(
    (row: InboxRow): PeekNotification => {
      const { n, comment } = openSearch(row.head);
      return { id: n, ...(comment ? { commentId: comment } : {}), unread: row.unread, ...peekActions };
    },
    [peekActions],
  );
  const peekKey = peekHere ? peek.key : null;
  const peekedRow =
    peekKey == null
      ? undefined
      : focusedRow?.head.task.key === peekKey
        ? focusedRow
        : rows.find((row) => row.head.task.key === peekKey);
  useEffect(() => {
    if (peekKey == null) return;
    peekedRef.current = peekedRow;
    setPeekNotification(VIEW_NAME, peekKey, peekedRow ? peekNotification(peekedRow) : null);
  }, [peekKey, peekedRow, peekNotification]);

  const peekRow = (row: InboxRow) => {
    peekedRef.current = row;
    togglePeek({
      key: row.head.task.key,
      keys: taskKeys,
      from: VIEW_NAME,
      notification: peekNotification(row),
      onMove: (key) => {
        const target = rows.find((entry) => entry.head.task.key === key);
        if (target) focusRow(target.id);
      },
    });
  };

  // The task keys act on the focused row's task once it has loaded.
  const focusedTask = useQuery({
    ...taskQuery(api, focusedRow?.head.task.key ?? ''),
    enabled: focusedRow != null,
  }).data;
  const fieldKeys = useTaskFieldKeys({
    targets: focusedTask && focusedRow && focusedTask.key === focusedRow.head.task.key ? focusedTask : null,
    enabled: !peekHere,
    anchors: anchorRef,
  });

  const unreadTotal = count ?? feed.data?.pages[0]?.unread ?? 0;
  useHotkeys({
    j: peekHere ? null : () => move(1),
    k: peekHere ? null : () => move(-1),
    ArrowDown: peekHere ? null : () => move(1),
    ArrowUp: peekHere ? null : () => move(-1),
    ArrowRight: focusedRow && isGroup(focusedRow) ? () => setGroup(focusedRow.id, true) : null,
    ArrowLeft: focusedRow && isGroup(focusedRow) ? () => setGroup(focusedRow.id, false) : null,
    Space: {
      enabled: focusedRow != null,
      preventDefault: false,
      handler: (event) => {
        // Space on a button of the header presses it; on a row or the page it peeks.
        if (!focusedRow || !onRowOrPage(event.target)) return;
        event.preventDefault();
        peekRow(focusedRow);
      },
    },
    Enter: {
      enabled: focusedRow != null && !peekHere,
      // From the page or the focused row; buttons keep their own Enter.
      when: ({ target }) =>
        target === document.body ||
        target === document.documentElement ||
        (focusedRow != null && target === elements.current.get(focusedRow.id)),
      handler: () => {
        if (!focusedRow) return;
        if (isGroup(focusedRow)) setGroup(focusedRow.id, !expanded.has(focusedRow.id));
        else openRow(focusedRow);
      },
    },
    // With the peek open, U is the peek's: it marks the peeked notification.
    u: focusedRow && !peekHere ? () => toggleRead(focusedRow) : null,
    'Shift+u': unreadTotal > 0 ? () => void markAll() : null,
    v: () => setTab(tab === 'unread' ? 'all' : 'unread'),
  });

  const onRowClick = (row: InboxRow) => (event: MouseEvent<HTMLElement>) => {
    // New tabs and windows follow the link itself; its ?n= marks the notification read there.
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    setFocusedId(row.id);
    openRow(row);
  };

  // ---- Drawing -----------------------------------------------------------------------------------------
  const today = now == null ? null : localToday(new Date(now));
  const names = useMemo(() => mentionNames(members, me?.user.name), [members, me?.user.name]);
  const viewerId = me?.user.id;

  const rowProps = (row: InboxRow): NotificationRowProps => {
    const head = row.head;
    const group = isGroup(row)
      ? {
          count: row.items.length,
          expanded: expanded.has(row.id),
          onToggle: () => {
            setFocusedId(row.id);
            setGroup(row.id, !expanded.has(row.id));
          },
          items: row.items.map((item) => ({
            id: item.id,
            commentKind: item.commentKind,
            time: now == null ? '' : timeText(item.createdAt, now),
            excerpt: item.excerpt,
            commentDeleted: item.commentDeleted,
          })),
        }
      : null;
    const { n, comment } = openSearch(head);
    const href = `${taskWebPath(workspace, head.task.projectKey, head.task.key)}?n=${n}${comment ? `&comment=${comment}` : ''}`;
    return {
      kind: head.kind,
      unread: row.unread,
      actor: head.actor ? { name: head.actor.name, kind: head.actor.kind } : null,
      onBehalfOf: head.onBehalfOf
        ? { name: head.onBehalfOf.name, isYou: head.onBehalfOf.id === viewerId }
        : null,
      source: sourceText(head),
      statusTo: head.statusTo,
      commentKind: head.commentKind,
      task: {
        key: head.task.key,
        title: head.task.title,
        status: head.task.status,
        archived: head.task.archived,
      },
      time: now == null ? '' : timeText(head.createdAt, now),
      dateTime: head.createdAt,
      excerpt: head.excerpt,
      commentDeleted: head.commentDeleted,
      mentionNames: names,
      summary: head.summaryFirstLine,
      reason: head.checkAgainReason,
      chip: chipFor(head, today),
      group,
      focused: row.id === focusedId,
      href,
      onClick: onRowClick(row),
      onFocus: () => setFocusedId(row.id),
      rowRef: (node: HTMLElement | null) => {
        if (node) elements.current.set(row.id, node);
        else elements.current.delete(row.id);
        if (row.id === focusedId) anchorRef.current = node;
      },
      id: `notification-${row.id}`,
    };
  };

  const loadError = !loaded && feed.isError ? describeError(feed.error) : null;
  const shownCount = rows.reduce((sum, row) => sum + row.items.length, 0);
  const sections = now == null ? null : sectionsOf(rows, now);

  return (
    <div className="flex h-dvh min-h-0 min-w-0 flex-1 flex-col bg-bg text-fg">
      <header
        data-view-header
        className="relative z-3 flex h-13 shrink-0 items-center gap-2 border-b border-line-soft pr-3.5 pl-4.5"
      >
        <h1 className="m-0 mr-3.5 font-serif text-xl font-medium">Inbox</h1>
        <InboxTabs value={tab} onChange={setTab} unreadCount={count ?? 0} />
        <span className="min-w-2 flex-1" />
        <Button
          variant="secondary"
          kbd="⇧U"
          aria-keyshortcuts="Shift+U"
          isDisabled={unreadTotal === 0}
          onPress={() => void markAll()}
        >
          Mark all read
        </Button>
        <Button
          variant="secondary"
          iconOnly
          aria-label="Notification settings"
          onPress={() => void navigate({ to: '/w/$workspace/settings/notifications', params: { workspace } })}
        >
          <GearGlyph className="size-3.5" />
        </Button>
      </header>
      <div className="flex min-h-0 flex-1 flex-col overflow-y-auto">
        {loadError ? (
          <div className="px-4.5 pt-4">
            <Banner
              action={
                <Button
                  variant="secondary"
                  size="sm"
                  isPending={feed.isFetching}
                  onPress={() => void feed.refetch()}
                >
                  Try again
                </Button>
              }
            >
              Couldn't load your notifications. {loadError.message}
            </Banner>
          </div>
        ) : !loaded ? (
          <InboxLoading />
        ) : rows.length === 0 && tab === 'unread' && items.length === 0 && probe.isPending ? (
          <InboxLoading />
        ) : rows.length === 0 ? (
          never ? (
            <Centered>
              <EmptyState
                align="center"
                size="lg"
                title="Nothing here yet"
                text="When someone mentions you, assigns you a task or an agent finishes work for you, it lands here. Choose what notifies you in Notification settings."
                action={
                  <Button
                    variant="secondary"
                    onPress={() =>
                      void navigate({ to: '/w/$workspace/settings/notifications', params: { workspace } })
                    }
                  >
                    Notification settings
                  </Button>
                }
              />
            </Centered>
          ) : (
            <Centered>
              <EmptyState
                align="center"
                size="lg"
                title="Nothing new"
                text="You've read everything. Older notifications are under All."
              />
            </Centered>
          )
        ) : (
          <div className="flex flex-col pb-6">
            {sections ? (
              sections.map((section) => (
                <section key={section.day} aria-label={DAY_TITLES[section.day]}>
                  <InboxDayHeader title={DAY_TITLES[section.day]} count={section.count} />
                  <ul className="m-0 list-none p-0">
                    {section.rows.map((row) => (
                      <li key={row.id}>
                        <NotificationRow {...rowProps(row)} />
                      </li>
                    ))}
                  </ul>
                </section>
              ))
            ) : (
              <ul aria-label="Notifications" className="m-0 list-none p-0">
                {rows.map((row) => (
                  <li key={row.id}>
                    <NotificationRow {...rowProps(row)} />
                  </li>
                ))}
              </ul>
            )}
            {feed.hasNextPage || (tab === 'unread' && unreadTotal > shownCount) ? (
              <div className="flex items-center justify-center gap-3 py-3.5 text-sm text-fg-2">
                <span className="tabular-nums">
                  {tab === 'unread' && unreadTotal > shownCount
                    ? `Showing ${shownCount} of ${unreadTotal}`
                    : `Showing ${shownCount}`}
                </span>
                {feed.hasNextPage ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    isPending={feed.isFetchingNextPage}
                    onPress={() => void feed.fetchNextPage()}
                  >
                    Load {INBOX_PAGE_SIZE} more
                  </Button>
                ) : null}
              </div>
            ) : null}
          </div>
        )}
      </div>
      {fieldKeys.pickers}
    </div>
  );
}

/** A grouped row: several mentions folded together. */
function isGroup(row: InboxRow): boolean {
  return row.items.length > 1;
}

/** The chip at the end of the task line: today's check-again day or due date. */
function chipFor(notification: Notification, today: string | null): ReactNode {
  if (!today || notification.onDate !== today) return null;
  if (notification.kind === 'check_again') return <CheckAgainChip on={notification.onDate} today={today} />;
  if (notification.kind === 'due') {
    return <span className="text-xs font-medium whitespace-nowrap text-fg">Due today</span>;
  }
  return null;
}

/** Names drawn as mentions in excerpts: every member, the viewer first. */
function mentionNames(members: readonly Member[] | undefined, viewer: string | undefined): string[] {
  const names = (members ?? []).map((member) => member.name);
  return viewer ? [viewer, ...names] : names;
}

function Centered({ children }: { children: ReactNode }) {
  return (
    <div className="flex flex-1 flex-col items-center justify-center pb-16">
      <span aria-hidden className="grid size-11 place-items-center rounded-md bg-bg-lane text-fg-2">
        <InboxGlyph />
      </span>
      {children}
    </div>
  );
}

/** Frames 022 and 025: a day heading and six loading rows. */
function InboxLoading() {
  const widths: readonly (readonly [string, string])[] = [
    ['33%', '45%'],
    ['22%', '60%'],
    ['33%', '22%'],
    ['45%', '33%'],
    ['22%', '45%'],
    ['33%', '15%'],
  ];
  return (
    <div aria-busy="true" aria-label="Loading your notifications" role="status">
      <div className="flex h-10 items-center border-b border-line px-4">
        <Skeleton width={48} />
      </div>
      {widths.map((pair) => (
        <NotificationRowSkeleton key={pair.join()} widths={pair as [string, string]} />
      ))}
    </div>
  );
}

/** The page itself or a notification row (not a header button). */
function onRowOrPage(target: EventTarget | null): boolean {
  if (target === document.body || target === document.documentElement) return true;
  return target instanceof Element && target.closest('[data-notification]') != null;
}

function isTyping(): boolean {
  const active = document.activeElement;
  return active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement;
}
