// The page the window shows when the active server can't be reached (M9 frames 089–092). It says when
// the server last answered and counts down to the next automatic try; Try again (↵) tries now. Another
// saved server is one press away, and so are the app settings. The page reads the main process's state
// every tick, so when the server answers it says so while the window goes back to the server.

import type { DesktopServer } from '@zamu/contracts/desktop';
import { useEffect, useRef, useState } from 'react';
import { Button } from '~/ui/Button';
import { APP_PAGES, type OfflineState } from '../../../src/shared/app-api';
import { useApp, useLoad } from '../app-context';
import { displayAddress, modKey, secondsUntil, timeAgo } from '../format';
import { CenteredPage, IconTile, PageText, PageTitle, StatusLine, usePageKeys } from '../parts';

export function OfflinePage() {
  const { api, now, tickMs, navigate } = useApp();
  const servers = useLoad(() => api.listServers());
  const [state, setState] = useState<OfflineState | null | undefined>(undefined);
  /** The last server the page showed as offline, kept for the "back online" line. */
  const last = useRef<DesktopServer | null>(null);
  const [lastOkAt, setLastOkAt] = useState<string | null>(null);
  const [time, setTime] = useState(now);
  const [retrying, setRetrying] = useState(false);

  useEffect(() => {
    let live = true;
    const read = async () => {
      try {
        const next = await api.offlineState();
        if (!live) return;
        if (next) {
          last.current = next.server;
          setLastOkAt(next.lastOkAt);
        }
        setState(next);
      } catch {
        // Keep the last state; the next tick asks again.
      }
      if (live) setTime(now());
    };
    void read();
    const timer = setInterval(() => void read(), tickMs);
    return () => {
      live = false;
      clearInterval(timer);
    };
  }, [api, now, tickMs]);

  const server = state?.server ?? last.current;
  const back = state === null;
  const other = (servers.data ?? []).find((item) => item.id !== server?.id && !item.active) ?? null;

  const retry = async () => {
    if (back || retrying) return;
    setRetrying(true);
    try {
      await api.retryNow();
    } finally {
      setRetrying(false);
    }
  };
  usePageKeys({ onEnter: () => void retry() });

  if (state === undefined)
    return (
      <CenteredPage platform={api.platform} width={440}>
        {null}
      </CenteredPage>
    );

  const address = server ? displayAddress(server.url) : 'The server';
  const seconds = state?.nextRetryAt ? secondsUntil(state.nextRetryAt, time) : 0;

  return (
    <CenteredPage platform={api.platform} width={440}>
      <IconTile>
        <svg
          aria-hidden
          width="24"
          height="24"
          viewBox="0 0 16 16"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.3"
          strokeLinecap="round"
        >
          <path d="M2 6.2a9 9 0 0 1 12 0M4.3 8.6a5.6 5.6 0 0 1 7.4 0M6.6 11a2.2 2.2 0 0 1 2.8 0M2.5 2.5l11 11" />
        </svg>
      </IconTile>
      <PageTitle>{back ? 'Back online' : `Can’t reach ${server?.name ?? 'the server'}`}</PageTitle>
      <PageText>
        {lastOkAt
          ? `${address} last answered ${timeAgo(lastOkAt, time)}.`
          : `${address} hasn’t answered since the app opened.`}{' '}
        Your work is safe on the server; this window waits for it.
      </PageText>
      {back ? (
        <StatusLine tone="ok">{server?.name ?? 'The server'} answered. Loading where you were…</StatusLine>
      ) : (
        <StatusLine tone="busy">
          {retrying || seconds === 0
            ? 'Trying again now.'
            : `Trying again in ${seconds} ${seconds === 1 ? 'second' : 'seconds'}.`}{' '}
          Notifications wait until it answers.
        </StatusLine>
      )}
      <div className="flex flex-wrap gap-2">
        <Button kbd="↵" isPending={retrying} isDisabled={back} onPress={() => void retry()}>
          Try again
        </Button>
        {other ? (
          <Button
            variant="secondary"
            kbd={other.shortcut ? modKey(api.platform, String(other.shortcut)) : undefined}
            onPress={() => void api.activate(other.id)}
          >
            Switch to {other.name}
          </Button>
        ) : null}
        <Button variant="quiet" onPress={() => navigate(APP_PAGES.settings)}>
          App settings
        </Button>
      </div>
    </CenteredPage>
  );
}
