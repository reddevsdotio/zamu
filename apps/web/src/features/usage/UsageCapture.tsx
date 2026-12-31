// Turns usage capture on for the signed-in pages while the server records usage (M11). Mounted once in
// the /w/$workspace layout, before the shell, so its effect runs before those that fetch. It draws
// nothing and starts in an effect: the server's HTML and the first render are the same with it on or off.
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useRouter } from '@tanstack/react-router';
import { useEffect } from 'react';
import { meQuery } from '~/features/projects/queries';
import { useApi } from '~/lib/workspace';
import { startUsageTracker } from './tracker';

export function UsageCapture() {
  const router = useRouter();
  const queryClient = useQueryClient();
  const isOn = useQuery(meQuery(useApi())).data?.usageAnalytics === true;
  useEffect(() => {
    if (!isOn) return;
    return startUsageTracker({
      router,
      isWaitingForData: () =>
        queryClient.isFetching({ type: 'active', predicate: ({ state }) => state.status === 'pending' }) > 0,
    });
  }, [isOn, router, queryClient]);
  return null;
}
