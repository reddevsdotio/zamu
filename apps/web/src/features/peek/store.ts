import { useSyncExternalStore } from 'react';
import { track } from '~/features/usage/track';

/**
 * The peek (M5): a temporary overlay with a task's essentials, opened with Space on a selected row or
 * card. The list (M5-11), board (M5-12) and Home (M5-14) call openPeek; the task view workstream
 * (M5-13) renders it in <PeekHost />, mounted once in the shell.
 *
 * Keep this file as the contract between those workstreams; change it only from the primary session.
 */

export interface PeekRequest {
  /** The task shown: "PAY-142". */
  key: string;
  /** The view's ordered keys, so J / K move the peek to the next or previous task. */
  keys: readonly string[];
  /** Where it was opened: "List", "Board", "Home". Used when Enter opens the full task view. */
  from: string;
  /** Called with the new key when J / K move the peek, so the view can move its focus along. */
  onMove?: (key: string) => void;
  /**
   * M9: opened from the Inbox, the notification behind the peeked task. The peek then says "From your
   * Inbox", U marks it read or unread and Enter opens the task with ?n= (and &comment=), like the row.
   * It belongs to one key: J / K drop it, and the Inbox sets the next one with setPeekNotification.
   */
  notification?: PeekNotification;
}

export interface PeekNotification {
  /** The notification id, sent as ?n= so the task view marks it read and offers "Back to Inbox". */
  id: string;
  /** A mention's comment, sent as &comment= so the task view lands on it. */
  commentId?: string;
  unread: boolean;
  /** U in the peek. */
  toggleRead: () => void;
  /** Called before Enter opens the task, so the Inbox focuses the row again on the way back. */
  onOpen?: () => void;
}

let current: PeekRequest | null = null;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function openPeek(request: PeekRequest) {
  track('task.open', 'peek');
  current = request;
  emit();
}

export function closePeek() {
  if (!current) return;
  current = null;
  emit();
}

/** Space on the same task closes it; on another task it switches. */
export function togglePeek(request: PeekRequest) {
  if (current?.key === request.key) closePeek();
  else openPeek(request);
}

/** Move to another key of the same request (J / K). */
export function movePeek(key: string) {
  if (!current) return;
  const { notification: _previous, ...rest } = current;
  current = { ...rest, key };
  current.onMove?.(key);
  emit();
}

/** Same notification in the same read state. The callbacks are not compared: keep them stable. */
function sameNotification(a: PeekNotification | undefined, b: PeekNotification | null): boolean {
  if (!a || !b) return !a && !b;
  return a.id === b.id && a.commentId === b.commentId && a.unread === b.unread;
}

/**
 * Sets or clears the notification of the open peek, when it still shows `key` and was opened from `from`
 * (the Inbox keeps it in step with its rows: J / K, U, a refetch). Nothing happens when it is unchanged.
 */
export function setPeekNotification(from: string, key: string, notification: PeekNotification | null) {
  if (!current || current.from !== from || current.key !== key) return;
  if (sameNotification(current.notification, notification)) return;
  if (notification) current = { ...current, notification };
  else {
    const { notification: _previous, ...rest } = current;
    current = rest;
  }
  emit();
}

export function usePeek(): PeekRequest | null {
  return useSyncExternalStore(
    subscribe,
    () => current,
    () => null,
  );
}

export function isPeekOpen(): boolean {
  return current !== null;
}
