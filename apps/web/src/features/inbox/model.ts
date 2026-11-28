// What the Inbox screen draws from the feed (M9, frames 009–028): notifications folded into rows by
// group, rows split into Today, Yesterday and Earlier in the browser's time zone, display times, the
// words for rows without an actor, and the task address a row opens (?n= marks it read there, and a
// mention adds ?comment= to land on the comment). Pure functions, so the rules are tested on their own.

import type { Notification } from '@zamu/contracts';
import { formatDay } from '~/features/tasks/format';

/** One row of the Inbox: a notification alone, or a group of mentions folded under its newest one. */
export interface InboxRow {
  /** The head's id: the row's identity for focus and keys. */
  id: string;
  /** The newest notification of the group, whose words the row shows. */
  head: Notification;
  /** Every notification of the row, newest first (the head first). */
  items: readonly Notification[];
  /** True while any of them is unread. */
  unread: boolean;
}

/**
 * Folds the feed into rows. Notifications with the same groupId are one row at the place of the newest
 * (the feed is newest first). Only mentions fold: their children list each comment or note, which the
 * other kinds don't have.
 */
export function foldNotifications(items: readonly Notification[]): InboxRow[] {
  const rows: { head: Notification; items: Notification[] }[] = [];
  const byGroup = new Map<string, { head: Notification; items: Notification[] }>();
  for (const item of items) {
    const groupKey = item.kind === 'mention' ? item.groupId : `id:${item.id}`;
    const existing = byGroup.get(groupKey);
    if (existing) {
      existing.items.push(item);
      continue;
    }
    const row = { head: item, items: [item] };
    byGroup.set(groupKey, row);
    rows.push(row);
  }
  return rows.map((row) => ({
    id: row.head.id,
    head: row.head,
    items: row.items,
    unread: row.items.some((item) => item.readAt == null),
  }));
}

export type InboxDay = 'today' | 'yesterday' | 'earlier';

export const DAY_TITLES: Record<InboxDay, string> = {
  today: 'Today',
  yesterday: 'Yesterday',
  earlier: 'Earlier',
};

function startOfLocalDay(time: number): number {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
}

/** Which day heading a time falls under, in the browser's zone. */
export function dayOf(iso: string, now: number): InboxDay {
  const today = startOfLocalDay(now);
  const at = Date.parse(iso);
  if (at >= today) return 'today';
  const yesterday = startOfLocalDay(today - 1);
  return at >= yesterday ? 'yesterday' : 'earlier';
}

/** "9:41" today and yesterday, "Nov 25" before. */
export function timeText(iso: string, now: number): string {
  const date = new Date(iso);
  if (dayOf(iso, now) !== 'earlier')
    return `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
  return formatDay(date, new Date(now));
}

export interface InboxSection {
  day: InboxDay;
  /** Notifications under the heading (a group counts each of its own). */
  count: number;
  rows: InboxRow[];
}

/** Rows under their day headings, in feed order; empty days are left out. */
export function sectionsOf(rows: readonly InboxRow[], now: number): InboxSection[] {
  const sections: InboxSection[] = [];
  for (const row of rows) {
    const day = dayOf(row.head.createdAt, now);
    let section = sections.find((entry) => entry.day === day);
    if (!section) {
      section = { day, count: 0, rows: [] };
      sections.push(section);
    }
    section.rows.push(row);
    section.count += row.items.length;
  }
  return sections;
}

/**
 * Who a row without an actor names. A git move to In review reads the request from its URL: "#482
 * opened" (the move happens when the request opens, never on a merge). A removed account reads
 * "Someone".
 */
export function sourceText(notification: Pick<Notification, 'kind' | 'actor' | 'cause'>): string | null {
  if (notification.actor) return null;
  if (notification.kind === 'check_again' || notification.kind === 'due') return null;
  if (notification.kind === 'review') {
    const number = requestNumber(notification.cause);
    return number ? `#${number} opened` : 'A pull request opened';
  }
  return 'Someone';
}

/** The number at the end of a pull or merge request URL: …/pull/482, …/merge_requests/17, …/pulls/9. */
export function requestNumber(url: string | null): string | null {
  if (!url) return null;
  const match = /\/(?:pull|pulls|merge_requests)\/(\d+)(?:[/?#]|$)/.exec(url);
  return match?.[1] ?? null;
}

/** The search a row opens the task with: ?n= always, ?comment= for a mention whose comment is there. */
export function openSearch(notification: Notification): { n: string; comment?: string } {
  const comment =
    notification.kind === 'mention' && notification.commentId && !notification.commentDeleted
      ? notification.commentId
      : undefined;
  return comment ? { n: notification.id, comment } : { n: notification.id };
}

/** Distinct task keys in row order, for J / K in the peek and the task view. */
export function taskKeysOf(rows: readonly InboxRow[]): string[] {
  return [...new Set(rows.map((row) => row.head.task.key))];
}

/** Ids of every notification in the rows that are still unread. */
export function unreadIdsOf(rows: readonly InboxRow[]): string[] {
  return rows.flatMap((row) => row.items.filter((item) => item.readAt == null).map((item) => item.id));
}
