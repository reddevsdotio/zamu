// The person's notification switches (M9): read from the cached me (GET /me notifications), saved with
// PATCH /me { notifications: { <kind>: on } }. The switches belong to the account, not the workspace, so a
// change updates the cached me of every workspace. The switch flips at once and goes back when the
// server refuses.

import { type Query, useMutation, useQueryClient } from '@tanstack/react-query';
import { DEFAULT_NOTIFICATION_SETTINGS, type Me, type NotificationSettings } from '@zamu/contracts';
import { useApi } from '~/lib/workspace';

export type NotificationSettingKey = keyof NotificationSettings;

/** The switches in the order the page lists them, with their words (frames 031–034). */
export const NOTIFICATION_SWITCHES: readonly {
  key: NotificationSettingKey;
  title: string;
  description: string;
}[] = [
  { key: 'mention', title: 'Mentions', description: 'Someone mentions you in a comment or a work note.' },
  { key: 'assigned', title: 'Assigned to you', description: 'A person or an agent assigns you a task.' },
  {
    key: 'review',
    title: 'Needs your review',
    description: 'A task moves to In review and waits on you: you created it, or its agent acts for you.',
  },
  {
    key: 'agentFinished',
    title: 'Agent finished',
    description: 'An agent acting for you moves a task to In review or Done.',
  },
  {
    key: 'dates',
    title: 'Check-again and due dates',
    description: 'A task of yours reaches its check-again day or its due date. Sent at 7:00, server time.',
  },
];

/** The switches of a me; a server from before 0.13.0 sends none, which reads as all on. */
export function notificationSettingsOf(me: Me | undefined): NotificationSettings {
  return { ...DEFAULT_NOTIFICATION_SETTINGS, ...me?.notifications };
}

/** Whether a cached query is me.get of any workspace: ['w', slug, 'me', 'get']. */
function isMeQuery(query: Query): boolean {
  const [path] = query.queryKey;
  return Array.isArray(path) && path[0] === 'w' && path[2] === 'me' && path[3] === 'get';
}

function withSetting(me: Me, patch: Partial<NotificationSettings>): Me {
  return { ...me, notifications: { ...notificationSettingsOf(me), ...patch } };
}

/** Saves one switch at a time: `mutate({ review: false })`. */
export function useSaveNotificationSetting() {
  const api = useApi();
  const queryClient = useQueryClient();
  return useMutation({
    mutationKey: [...api.orpc.me.update.mutationKey(), 'notifications'],
    mutationFn: (patch: Partial<NotificationSettings>) => api.client.me.update({ notifications: patch }),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ predicate: isMeQuery });
      const previous = queryClient.getQueriesData<Me>({ predicate: isMeQuery });
      queryClient.setQueriesData<Me>({ predicate: isMeQuery }, (me) => (me ? withSetting(me, patch) : me));
      return { previous };
    },
    onError: (_error, _patch, context) => {
      for (const [queryKey, data] of context?.previous ?? []) queryClient.setQueryData(queryKey, data);
    },
    onSuccess: (me) => {
      const saved = notificationSettingsOf(me);
      queryClient.setQueriesData<Me>({ predicate: isMeQuery }, (cached) =>
        cached ? withSetting(cached, saved) : cached,
      );
    },
  });
}
