// Usage analytics in the browser (M11): one view event per page visited, the interface events of
// track(), and their delivery to POST /usage/events. <UsageCapture> starts it while the server records
// usage; until then there is no listener, no timer and no request.
//
// A visit starts when the navigation to a page starts and ends at the next navigation or when the page
// is closed. Only another pathname is another page: a filter, a tab in the search or #comment is not.
// Load time runs until the page's first data is on screen. The loaders only start the queries in the
// browser (settleOnServer), so the router being done is not enough: every query a component waits for
// must have answered too.
//
// Events leave in batches every 10 seconds and whenever the page is hidden, which is the last moment a
// browser promises to tell us about. A batch that fails is dropped: usage is not worth a retry queue
// or an error on screen.
import type { AnyRouter } from '@tanstack/react-router';
import {
  API_PREFIX,
  type BrowserUsageEventInput,
  MAX_BROWSER_USAGE_EVENTS,
  USAGE_CLIENT_HEADER,
  WORKSPACE_HEADER,
} from '@zamu/contracts';
import { type UsagePage, usagePageOf } from './page';
import { setActiveTracker, usageClient } from './track';

export const USAGE_EVENTS_URL = `${API_PREFIX}/usage/events`;
export const USAGE_SEND_INTERVAL_MS = 10_000;
/** Events kept while they wait to be sent; the oldest go first. */
export const MAX_QUEUED_USAGE_EVENTS = 200;
/** Frames in a row without a pending query before a page counts as loaded: one renders, one paints. */
const QUIET_FRAMES = 2;

interface Visit {
  page: UsagePage | null;
  pathname: string;
  /** The place in the browser's history. A redirect keeps it, a click on a link does not. */
  historyIndex: number;
  /** When the navigation started: wall clock for the event, performance.now() for the load time. */
  at: number;
  startedAt: number;
  /** The router has finished with this navigation. */
  isResolved: boolean;
  /** False once the load time is known, or can't be (the tab was hidden while the page loaded). */
  isLoading: boolean;
  loadMs: number | null;
  visibleMs: number;
  /** performance.now() when the page became visible; null while it is hidden. */
  visibleSince: number | null;
}

export interface UsageTrackerOptions {
  router: AnyRouter;
  /** Whether a component on screen still waits for the first answer of a query. */
  isWaitingForData: () => boolean;
}

/** Routers that have navigated since the document loaded: their next visit is not the document's load. */
const navigated = new WeakSet<AnyRouter>();

/** Whether the page at `pathname` is the one this document was loaded for, as after a reload. */
function isDocumentLoad(router: AnyRouter, pathname: string): boolean {
  if (navigated.has(router)) return false;
  const [entry] = performance.getEntriesByType?.('navigation') ?? [];
  return entry !== undefined && new URL(entry.name, window.location.origin).pathname === pathname;
}

const isVisible = () => document.visibilityState === 'visible';

/** Starts capturing. Returns the function that stops it and sends what is left. */
export function startUsageTracker({ router, isWaitingForData }: UsageTrackerOptions): () => void {
  let visit: Visit | null = null;
  let queue: { workspace: string; event: BrowserUsageEventInput }[] = [];
  let timer: ReturnType<typeof setTimeout> | undefined;

  function enqueue(workspace: string, event: BrowserUsageEventInput) {
    queue.push({ workspace, event });
    if (queue.length > MAX_QUEUED_USAGE_EVENTS) queue.shift();
    timer ??= setTimeout(flush, USAGE_SEND_INTERVAL_MS);
  }

  function flush() {
    clearTimeout(timer);
    timer = undefined;
    const waiting = queue;
    queue = [];
    for (const workspace of new Set(waiting.map((item) => item.workspace))) {
      const events = waiting.filter((item) => item.workspace === workspace).map(({ event }) => event);
      for (let from = 0; from < events.length; from += MAX_BROWSER_USAGE_EVENTS) {
        send(workspace, events.slice(from, from + MAX_BROWSER_USAGE_EVENTS));
      }
    }
  }

  function open(pathname: string, historyIndex: number, startedAt: number, isMeasured: boolean) {
    const opened: Visit = {
      page: usagePageOf(router, pathname),
      pathname,
      historyIndex,
      at: performance.timeOrigin + startedAt,
      startedAt,
      isResolved: false,
      isLoading: isMeasured && isVisible(),
      loadMs: null,
      visibleMs: 0,
      visibleSince: isVisible() ? startedAt : null,
    };
    visit = opened;
    if (opened.isLoading) measure(opened);
    return opened;
  }

  /** Watches a visit's frames until its first data has painted. */
  function measure(measured: Visit) {
    let quiet = 0;
    const onFrame = () => {
      if (visit !== measured || !measured.isLoading) return;
      quiet = measured.isResolved && !isWaitingForData() ? quiet + 1 : 0;
      if (quiet < QUIET_FRAMES) {
        requestAnimationFrame(onFrame);
        return;
      }
      measured.isLoading = false;
      measured.loadMs = performance.now() - measured.startedAt;
    };
    requestAnimationFrame(onFrame);
  }

  function pause(paused: Visit) {
    if (paused.visibleSince !== null) paused.visibleMs += performance.now() - paused.visibleSince;
    paused.visibleSince = null;
  }

  function close() {
    if (!visit) return;
    const ended = visit;
    visit = null;
    pause(ended);
    if (!ended.page) return;
    const { workspace, route, project, task } = ended.page;
    enqueue(workspace, {
      kind: 'view',
      name: route,
      at: new Date(ended.at).toISOString(),
      project,
      task,
      durationMs: ended.loadMs === null ? null : Math.round(ended.loadMs),
      visibleMs: Math.round(ended.visibleMs),
    });
  }

  const onVisibilityChange = () => {
    if (isVisible()) {
      if (visit) visit.visibleSince ??= performance.now();
      return;
    }
    if (visit) {
      pause(visit);
      // A hidden tab paints nothing, so its load time would measure when the person came back.
      visit.isLoading = false;
    }
    flush();
  };
  const onPageHide = () => {
    close();
    flush();
  };
  const onPageShow = (event: PageTransitionEvent) => {
    // Back to a page the browser kept as it was: a visit of its own, with nothing to load.
    if (!event.persisted || visit) return;
    const { pathname, state } = router.latestLocation;
    open(pathname, state.__TSR_index, performance.now(), false);
  };

  const unsubscribe = [
    router.subscribe('onBeforeNavigate', ({ toLocation: { pathname, state } }) => {
      if (visit?.pathname === pathname) return;
      navigated.add(router);
      if (visit && !visit.isResolved && visit.historyIndex === state.__TSR_index) {
        // A redirect: the person never saw the first address, but they have been waiting since then.
        visit.page = usagePageOf(router, pathname);
        visit.pathname = pathname;
        return;
      }
      close();
      open(pathname, state.__TSR_index, performance.now(), true);
    }),
    router.subscribe('onResolved', ({ toLocation }) => {
      if (visit?.pathname === toLocation.pathname) visit.isResolved = true;
    }),
  ];
  document.addEventListener('visibilitychange', onVisibilityChange);
  window.addEventListener('pagehide', onPageHide);
  window.addEventListener('pageshow', onPageShow);

  const { pathname, state } = router.latestLocation;
  const isFirst = isDocumentLoad(router, pathname);
  open(pathname, state.__TSR_index, isFirst ? 0 : performance.now(), isFirst).isResolved =
    router.state.status !== 'pending';

  setActiveTracker({
    page: () => visit?.page ?? null,
    trackUi: (name, value) => {
      if (!visit?.page) return;
      const { workspace, route, project, task } = visit.page;
      enqueue(workspace, { kind: 'ui', name, value, at: new Date().toISOString(), route, project, task });
    },
    forget: (workspace) => {
      queue = queue.filter((item) => item.workspace !== workspace);
      // The visit goes on until the navigation away, but it has nowhere to be recorded.
      if (visit?.page?.workspace === workspace) visit.page = null;
    },
  });

  return () => {
    setActiveTracker(null);
    for (const off of unsubscribe) off();
    document.removeEventListener('visibilitychange', onVisibilityChange);
    window.removeEventListener('pagehide', onPageHide);
    window.removeEventListener('pageshow', onPageShow);
    // Leaving the workspace pages ended the last visit already. Any other stop (React running the
    // effect twice in development, the switch turned off) is not the end of a visit.
    visit = null;
    flush();
  };
}

/** keepalive lets the request outlive the page. */
function send(workspace: string, events: BrowserUsageEventInput[]) {
  fetch(USAGE_EVENTS_URL, {
    method: 'POST',
    keepalive: true,
    credentials: 'same-origin',
    headers: {
      'content-type': 'application/json',
      [WORKSPACE_HEADER]: workspace,
      [USAGE_CLIENT_HEADER]: usageClient(),
    },
    body: JSON.stringify({ events }),
  }).catch(() => {});
}
