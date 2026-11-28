// Inbox data (M9): the unread count for the sidebar and the Inbox tabs, the feed of one tab in pages of
// 50, and marking read and unread. The count rides the app-wide 30-second poll; the feed does not poll,
// so rows don't jump under the keyboard: it refetches when the count rises. Marking patches the cached
// feeds at once and moves the cached count by what the server says it changed; the mutation cache
// subscription in features/shell/home-count.ts then refreshes the count.

import {
  type InfiniteData,
  type QueryClient,
  useMutation,
  useQuery,
  useQueryClient,
} from '@tanstack/react-query';
import type { InboxCount, InboxMarkResult, InboxPage, InboxTab } from '@zamu/contracts';
import { useEffect, useRef } from 'react';
import { retryOnce } from '~/features/tasks/errors';
import type { WorkspaceApi } from '~/lib/orpc';
import { useApi } from '~/lib/workspace';

/** Rows per page: "Load 50 more". */
export const INBOX_PAGE_SIZE = 50;

/** The server takes at most this many ids per mark request (MAX_MARK_NOTIFICATIONS). */
const MARK_CHUNK = 200;

export function inboxCountQuery(api: WorkspaceApi) {
  return api.orpc.inbox.count.queryOptions({ retry: retryOnce });
}

/** The sidebar's and the tabs' unread count; undefined until it loads or when it fails. */
export function useInboxCount(): number | undefined {
  const api = useApi();
  return useQuery(inboxCountQuery(api)).data?.unread;
}

/** "3 unread" in the sidebar item's name. */
export function inboxCountLabel(count: number): string {
  return `${count} unread`;
}

export function inboxFeedQuery(api: WorkspaceApi, tab: InboxTab) {
  return api.orpc.inbox.list.infiniteOptions({
    input: (cursor: string | undefined) => ({
      tab,
      limit: INBOX_PAGE_SIZE,
      ...(cursor ? { cursor } : {}),
    }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last: InboxPage) => last.nextCursor ?? undefined,
    retry: retryOnce,
    // The keyboard works through these rows: they change on purpose, not on a timer.
    refetchInterval: false,
    refetchOnWindowFocus: false,
  });
}

/** Requests the Inbox route loader starts. */
export function prefetchInbox(api: WorkspaceApi, queryClient: QueryClient, tab: InboxTab) {
  return Promise.all([
    queryClient.prefetchInfiniteQuery(inboxFeedQuery(api, tab)),
    queryClient.prefetchQuery(inboxCountQuery(api)),
  ]);
}

type Feed = InfiniteData<InboxPage, string | undefined>;

/** Sets readAt on the cached rows of every feed: `at` for read, null for unread. */
export function patchReadState(
  api: WorkspaceApi,
  queryClient: QueryClient,
  ids: readonly string[],
  at: string | null,
): void {
  if (ids.length === 0) return;
  const set = new Set(ids);
  queryClient.setQueriesData<Feed>({ queryKey: api.orpc.inbox.list.key({ type: 'infinite' }) }, (feed) =>
    feed
      ? {
          ...feed,
          pages: feed.pages.map((page) => ({
            ...page,
            items: page.items.map((item) => (set.has(item.id) ? { ...item, readAt: at } : item)),
          })),
        }
      : feed,
  );
}

/** Moves the cached count by `delta` until the refetch answers. */
function shiftCount(api: WorkspaceApi, queryClient: QueryClient, delta: number): void {
  if (delta === 0) return;
  queryClient.setQueryData<InboxCount>(inboxCountQuery(api).queryKey, (count) =>
    count ? { unread: Math.max(0, count.unread + delta) } : count,
  );
}

function chunks<T>(list: readonly T[], size: number): T[][] {
  const out: T[][] = [];
  for (let index = 0; index < list.length; index += size) out.push(list.slice(index, index + size));
  return out;
}

async function markEach(
  ids: readonly string[],
  mark: (input: { ids: string[] }) => Promise<InboxMarkResult>,
): Promise<InboxMarkResult> {
  const changed: string[] = [];
  for (const part of chunks(ids, MARK_CHUNK)) changed.push(...(await mark({ ids: part })).ids);
  return { marked: changed.length, ids: changed };
}

export interface InboxMarks {
  /** Marks the ids read (U on an unread row, opening it). */
  markRead: (ids: readonly string[]) => Promise<InboxMarkResult>;
  /** Marks the ids unread (U on a read row, Undo after mark all read). */
  markUnread: (ids: readonly string[]) => Promise<InboxMarkResult>;
  /** Marks every unread row created before `before`; returns their ids for Undo. */
  markAllRead: (before: string) => Promise<InboxMarkResult>;
}

/**
 * Read state changes. The cached rows change before the request and go back when it fails; the count
 * moves by what the server changed.
 */
export function useInboxMarks(): InboxMarks {
  const api = useApi();
  const queryClient = useQueryClient();
  const read = useMutation({
    mutationKey: api.orpc.inbox.read.mutationKey(),
    mutationFn: (ids: readonly string[]) => markEach(ids, (input) => api.client.inbox.read(input)),
    onMutate: (ids) => patchReadState(api, queryClient, ids, new Date().toISOString()),
    onError: (_error, ids) => patchReadState(api, queryClient, ids, null),
    onSuccess: (result) => shiftCount(api, queryClient, -result.marked),
  });
  const unread = useMutation({
    mutationKey: api.orpc.inbox.unread.mutationKey(),
    mutationFn: (ids: readonly string[]) => markEach(ids, (input) => api.client.inbox.unread(input)),
    onMutate: (ids) => patchReadState(api, queryClient, ids, null),
    onError: (_error, ids) => patchReadState(api, queryClient, ids, new Date().toISOString()),
    onSuccess: (result) => shiftCount(api, queryClient, result.marked),
  });
  const all = useMutation({
    mutationKey: api.orpc.inbox.readAll.mutationKey(),
    mutationFn: (before: string) => api.client.inbox.readAll({ before }),
    onSuccess: (result) => {
      patchReadState(api, queryClient, result.ids, new Date().toISOString());
      shiftCount(api, queryClient, -result.marked);
    },
  });
  return {
    markRead: (ids) => read.mutateAsync(ids),
    markUnread: (ids) => unread.mutateAsync(ids),
    markAllRead: (before) => all.mutateAsync(before),
  };
}

/**
 * The task view opened from a notification (?n=): marks it read once per id. Ids of someone else's
 * notifications change nothing on the server.
 */
export function useMarkOpenedNotification(id: string | undefined): void {
  const marks = useInboxMarks();
  const done = useRef<string | null>(null);
  useEffect(() => {
    if (!id || done.current === id) return;
    done.current = id;
    void marks.markRead([id]).catch(() => undefined);
  }, [id, marks]);
}
