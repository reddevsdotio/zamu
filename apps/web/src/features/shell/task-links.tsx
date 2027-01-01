// "Open task links in the desktop app" (Settings > You > Notifications), kept per browser because not every
// machine has the app. With it on, a task address opened from outside Zamu (chat, a git host, email) goes to
// Zamu for desktop as a zamu:// link. The decision is made once per page load:
//
//   - Only a fresh load counts. A reload, back or forward and a reopened tab have another navigation type,
//     and moving between tasks loads no page.
//   - A page opened from this server's own pages (a task in a new tab) has a referrer of this server.
//   - ?open=browser means the person asked for the browser (contracts desktop-links.ts). It is dropped from
//     the address afterwards.
//   - Inside the desktop app nothing is handed over, or the app would call itself.
//   - A signed-out visit is redirected to /signin?redirect=<task>, and the task goes to the app from there:
//     the app has its own session. The load that follows a single sign-on then stays in the browser.
//
// A tab opened in the background waits until the person looks at it. <TaskLinks> sits in the root, so the
// sign-in page has it too.

import { useRouterState } from '@tanstack/react-router';
import { OPEN_IN_BROWSER, OPEN_PARAM } from '@zamu/contracts';
import { useEffect, useSyncExternalStore } from 'react';
import { getDesktopBridge } from '~/features/desktop';
import { workspaceSlugFromPath } from '~/lib/workspace-paths';
import { clearHandover, DesktopAppToast, handOverToDesktopApp } from './desktop-app';
import { taskKeyFromPath } from './paths';

// ---- The setting --------------------------------------------------------------------------------------

/** localStorage: '1' while the setting is on. */
export const TASK_LINKS_KEY = 'zamu.task-links.in-app';

const listeners = new Set<() => void>();

export function taskLinksInApp(): boolean {
  try {
    return window.localStorage.getItem(TASK_LINKS_KEY) === '1';
  } catch {
    return false;
  }
}

/** Saves the choice. A browser that blocks storage keeps it off, and the switch shows that. */
export function setTaskLinksInApp(on: boolean): void {
  try {
    if (on) window.localStorage.setItem(TASK_LINKS_KEY, '1');
    else window.localStorage.removeItem(TASK_LINKS_KEY);
  } catch {
    // Blocked storage: nothing to save.
  }
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  // Another tab changed it.
  window.addEventListener('storage', listener);
  return () => {
    listeners.delete(listener);
    window.removeEventListener('storage', listener);
  };
}

/** The setting; off on the server and while hydrating. */
export function useTaskLinksInApp(): boolean {
  return useSyncExternalStore(subscribe, taskLinksInApp, () => false);
}

// ---- The decision -------------------------------------------------------------------------------------

/** What the browser knows about the page load. */
export interface PageLoad {
  /** The full address. */
  href: string;
  referrer: string;
  /** PerformanceNavigationTiming.type: navigate, reload, back_forward or prerender. */
  navigation: string | undefined;
}

export interface Handover {
  /** The task's full address, query and fragment kept. */
  url: string;
  /** The load ended on the sign-in page. */
  signedOut: boolean;
}

const isTask = (pathname: string) =>
  workspaceSlugFromPath(pathname) !== undefined && taskKeyFromPath(pathname) !== undefined;

function originOf(url: string): string | null {
  try {
    return new URL(url).origin;
  } catch {
    return null;
  }
}

/** The task address this page load was for, when it came from outside; null when it stays in the browser. */
export function handoverFor({ href, referrer, navigation }: PageLoad): Handover | null {
  if (navigation !== 'navigate') return null;
  const page = new URL(href);
  if (originOf(referrer) === page.origin) return null;
  const signedOut = page.pathname === '/signin';
  const target = signedOut ? page.searchParams.get('redirect') : page.href;
  if (!target) return null;
  let url: URL;
  try {
    url = new URL(target, page.origin);
  } catch {
    return null;
  }
  if (url.origin !== page.origin || !isTask(url.pathname)) return null;
  if (url.searchParams.get(OPEN_PARAM) === OPEN_IN_BROWSER) return null;
  return { url: url.href, signedOut };
}

/** sessionStorage: when this tab handed a task over from the sign-in page. */
const SIGNED_OUT_KEY = 'zamu.task-links.signed-out';
/** A sign-in that took longer than this is a new visit. */
const SIGN_IN_MS = 60 * 60_000;

/** Whether this load ends a sign-in whose task the app already has. Answers once. */
function endsSignIn(): boolean {
  try {
    const at = window.sessionStorage.getItem(SIGNED_OUT_KEY);
    window.sessionStorage.removeItem(SIGNED_OUT_KEY);
    return at !== null && Date.now() - Number(at) < SIGN_IN_MS;
  } catch {
    return false;
  }
}

function rememberSignedOut(): void {
  try {
    window.sessionStorage.setItem(SIGNED_OUT_KEY, String(Date.now()));
  } catch {
    // Blocked storage: after a single sign-on the task may go to the app a second time.
  }
}

/** Runs `run` now, or once the person switches to this tab. */
function whenVisible(run: () => void): void {
  if (document.visibilityState === 'visible') {
    run();
    return;
  }
  const onChange = () => {
    if (document.visibilityState !== 'visible') return;
    document.removeEventListener('visibilitychange', onChange);
    run();
  };
  document.addEventListener('visibilitychange', onChange);
}

function currentLoad(): PageLoad {
  const [entry] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  return { href: window.location.href, referrer: document.referrer, navigation: entry?.type };
}

let handled = false;

/** Tests: the next render counts as a new page load. */
export function resetTaskLinksForTests(): void {
  handled = false;
}

/** Hands the task this page was opened at to the desktop app, when the setting is on. Once per page load. */
export function handOverPageLoad(load: PageLoad = currentLoad()): void {
  if (handled) return;
  handled = true;
  if (getDesktopBridge() || !taskLinksInApp()) return;
  const handover = handoverFor(load);
  if (!handover) return;
  if (!handover.signedOut && endsSignIn()) return;
  if (handover.signedOut) rememberSignedOut();
  whenVisible(() => handOverToDesktopApp(handover.url));
}

// ---- In the page --------------------------------------------------------------------------------------

/** Hands the page over after it loaded, and shows what came of it. Mounted once, in the root route. */
export function TaskLinks() {
  const pathname = useRouterState({ select: (state) => state.location.pathname });
  const marked = useRouterState({
    select: (state) => (state.location.search as Record<string, unknown>)[OPEN_PARAM] === OPEN_IN_BROWSER,
  });
  useEffect(() => handOverPageLoad(), []);

  // The mark has done its work: without it, a copied address is the task's plain one.
  useEffect(() => {
    if (!marked || !isTask(pathname)) return;
    const url = new URL(window.location.href);
    url.searchParams.delete(OPEN_PARAM);
    window.history.replaceState(window.history.state, '', url);
  }, [marked, pathname]);

  // "Sent to the desktop app" is about the page that was opened, not the next one.
  // biome-ignore lint/correctness/useExhaustiveDependencies: leaving the page ends the message
  useEffect(() => () => clearHandover(), [pathname]);

  return <DesktopAppToast />;
}
