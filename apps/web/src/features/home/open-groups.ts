import { useQuery } from '@tanstack/react-query';
import type { HomeTab } from '@zamu/contracts';
import { useCallback, useSyncExternalStore } from 'react';
import { meQuery } from '~/features/tasks/queries';
import { storageKeyPrefix, workspaceStorageKey } from '~/lib/storage-keys';
import { useApi, useWorkspaceId } from '~/lib/workspace';

// Which Home groups the person opened or collapsed, remembered per workspace, person and tab in
// localStorage:
//   zamu:home-groups:v2:<workspace id>:<user id>:<tab>  = { "review": false, "mentions": true }
// Only the person's changes are stored; a group without an entry takes the default (the first group
// with rows starts open, the others and "Older than a week" collapsed). Until the signed-in person is
// known, changes stay in memory. The server render has no storage, so it draws the defaults.

const PREFIX = storageKeyPrefix('home-groups');

export type OpenOverrides = Readonly<Record<string, boolean>>;

const EMPTY: OpenOverrides = {};
const memory = new Map<string, OpenOverrides>();
const cache = new Map<string, { raw: string | null; value: OpenOverrides }>();
const listeners = new Set<() => void>();

/** The localStorage key of one person's groups on one Home tab; `userId` null until me.get answers. */
export function openGroupsKey(workspaceId: string, userId: string | null, tab: HomeTab): string {
  return workspaceStorageKey('home-groups', workspaceId, userId ?? '~', tab);
}

function storage(): Storage | null {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key.startsWith(PREFIX)) listener();
  };
  if (typeof window !== 'undefined') window.addEventListener('storage', onStorage);
  return () => {
    listeners.delete(listener);
    if (typeof window !== 'undefined') window.removeEventListener('storage', onStorage);
  };
}

function parse(raw: string | null): OpenOverrides {
  if (!raw) return EMPTY;
  try {
    const value = JSON.parse(raw) as unknown;
    if (!value || typeof value !== 'object' || Array.isArray(value)) return EMPTY;
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>).filter(
        (entry): entry is [string, boolean] => typeof entry[1] === 'boolean',
      ),
    );
  } catch {
    return EMPTY;
  }
}

function read(key: string): OpenOverrides {
  const kept = memory.get(key);
  if (kept) return kept;
  let raw: string | null = null;
  try {
    raw = storage()?.getItem(key) ?? null;
  } catch {
    raw = null;
  }
  const cached = cache.get(key);
  if (cached && cached.raw === raw) return cached.value;
  const value = parse(raw);
  cache.set(key, { raw, value });
  return value;
}

function write(key: string, value: OpenOverrides, persist: boolean) {
  if (persist) {
    try {
      if (Object.keys(value).length) storage()?.setItem(key, JSON.stringify(value));
      else storage()?.removeItem(key);
      memory.delete(key);
    } catch {
      memory.set(key, value);
    }
  } else {
    memory.set(key, value);
  }
  for (const listener of listeners) listener();
}

/** The person's opened and collapsed groups on this Home tab: [overrides, setOpen]. */
export function useOpenGroups(tab: HomeTab) {
  const api = useApi();
  const workspaceId = useWorkspaceId();
  const userId = useQuery(meQuery(api)).data?.user.id ?? null;
  const key = openGroupsKey(workspaceId, userId, tab);
  const overrides = useSyncExternalStore(
    subscribe,
    () => read(key),
    () => EMPTY,
  );
  const setOpen = useCallback(
    (group: string, open: boolean) => {
      const previous = read(key);
      if (previous[group] === open) return;
      write(key, { ...previous, [group]: open }, userId !== null);
    },
    [key, userId],
  );
  return [overrides, setOpen] as const;
}

/** Test helper. */
export function resetOpenGroupsForTests() {
  memory.clear();
  cache.clear();
}
