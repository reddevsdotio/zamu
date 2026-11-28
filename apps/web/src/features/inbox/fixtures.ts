// Test support (imported by *.test.ts(x) only): Inbox notifications in the shape GET /inbox answers, and an
// in-memory /inbox API with read state, paging and mark all read by `before`.

import type { InboxMarkResult, InboxPage, ListInboxInput, Notification, UserRef } from '@zamu/contracts';

export const ANA: UserRef = { id: '00000000-0000-4000-8000-000000000001', name: 'Ana Ruiz', kind: 'person' };
export const TOMAS: UserRef = {
  id: '00000000-0000-4000-8000-000000000002',
  name: 'Tomás Ferrer',
  kind: 'person',
};
export const CLAUDE: UserRef = {
  id: '00000000-0000-4000-8000-000000000003',
  name: 'claude-dev',
  kind: 'agent',
};
export const REVIEW_BOT: UserRef = {
  id: '00000000-0000-4000-8000-000000000004',
  name: 'review-bot',
  kind: 'agent',
};

let next = 0;

/** A notification id that sorts by creation: …0001, …0002. */
export function notificationId(n: number): string {
  return `90000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
}

export function notification(overrides: Partial<Notification> & Pick<Notification, 'kind'>): Notification {
  next += 1;
  const id = overrides.id ?? notificationId(next);
  return {
    id,
    createdAt: new Date().toISOString(),
    readAt: null,
    groupId: id,
    task: {
      key: 'PAY-142',
      projectKey: 'PAY',
      title: 'Retry failed payouts',
      status: 'in_review',
      archived: false,
    },
    actor: TOMAS,
    onBehalfOf: null,
    statusTo: null,
    cause: null,
    onDate: null,
    excerpt: null,
    commentId: null,
    commentKind: null,
    commentDeleted: false,
    summaryFirstLine: null,
    checkAgainReason: null,
    ...overrides,
  };
}

export interface FakeInbox {
  /** Newest first, as the server keeps them. */
  items: Notification[];
  calls: { list: ListInboxInput[]; read: string[][]; unread: string[][]; readAll: string[] };
  /** Makes list fail until set back to false. */
  failList: boolean;
  client: {
    list: (input: Partial<ListInboxInput>) => Promise<InboxPage>;
    count: () => Promise<{ unread: number }>;
    read: (input: { ids: string[] }) => Promise<InboxMarkResult>;
    unread: (input: { ids: string[] }) => Promise<InboxMarkResult>;
    readAll: (input: { before: string }) => Promise<InboxMarkResult>;
  };
}

/** The /inbox routes over `items`: cursors are offsets, `limit` pages them. */
export function createFakeInbox(items: Notification[]): FakeInbox {
  const fake: FakeInbox = {
    items,
    calls: { list: [], read: [], unread: [], readAll: [] },
    failList: false,
    client: {
      list: async (input) => {
        const full = { tab: input.tab ?? 'unread', limit: input.limit ?? 50, ...input } as ListInboxInput;
        fake.calls.list.push(full);
        if (fake.failList) throw new Error("The server didn't answer.");
        const shown = fake.items.filter((item) => full.tab === 'all' || item.readAt == null);
        const start = full.cursor ? Number(full.cursor) : 0;
        const page = shown.slice(start, start + full.limit);
        const end = start + page.length;
        return {
          items: structuredClone(page),
          nextCursor: end < shown.length ? String(end) : null,
          unread: fake.items.filter((item) => item.readAt == null).length,
        };
      },
      count: async () => ({ unread: fake.items.filter((item) => item.readAt == null).length }),
      read: async ({ ids }) => {
        fake.calls.read.push(ids);
        return mark(ids, new Date().toISOString());
      },
      unread: async ({ ids }) => {
        fake.calls.unread.push(ids);
        return mark(ids, null);
      },
      readAll: async ({ before }) => {
        fake.calls.readAll.push(before);
        const ids = fake.items
          .filter((item) => item.readAt == null && Date.parse(item.createdAt) < Date.parse(before))
          .map((item) => item.id);
        return mark(ids, new Date().toISOString());
      },
    },
  };
  const mark = (ids: readonly string[], at: string | null): InboxMarkResult => {
    const changed: string[] = [];
    for (const item of fake.items) {
      if (!ids.includes(item.id) || (item.readAt == null) === (at == null)) continue;
      item.readAt = at;
      changed.push(item.id);
    }
    return { marked: changed.length, ids: changed };
  };
  return fake;
}
