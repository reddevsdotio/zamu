// "Open in desktop app" (M9, frames 035–040): the task menu, the palette and ⇧O hand the task's zamu://
// link to the operating system. A browser can't tell whether an app took the link, so the page waits two
// seconds: when the app opens, the window loses focus; when the page still has focus and never lost
// it, nothing opened, and a toast offers the download. The link mirrors the web address
// (packages/contracts desktop-links.ts), so the app, the CLI and the web agree on it. Inside the desktop
// app (R2) there is nothing to open: the task menu, the palette and ⇧O leave it out, and the toast stays
// away.

import { desktopLinkFromWebUrl } from '@zamu/contracts';
import { useSyncExternalStore } from 'react';
import { useDesktop } from '~/features/desktop';
import { track } from '~/features/usage/track';
import { Toast, type ToastAction } from '~/ui';

/** Where the desktop app is published: the GitHub releases page. */
export const DESKTOP_DOWNLOAD_URL = 'https://github.com/reddevsdotio/zamu/releases';

/** How long the page waits before it decides nothing opened. */
export const NOTHING_OPENED_MS = 2_000;

export const NOTHING_OPENED_TEXT = 'Nothing opened? The desktop app may not be installed.';

/** What opening touches, so tests can stand in for the browser. */
export interface DesktopOpenDeps {
  /** Hands the link to the browser, which passes it to the app registered for zamu://. */
  open: (link: string) => void;
  hasFocus: () => boolean;
  setTimeout: (run: () => void, ms: number) => unknown;
  /** The window, for its blur event. */
  target: Pick<Window, 'addEventListener' | 'removeEventListener'>;
}

function clickLink(link: string): void {
  const anchor = document.createElement('a');
  anchor.href = link;
  anchor.rel = 'noreferrer';
  anchor.style.display = 'none';
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
}

const browserDeps = (): DesktopOpenDeps => ({
  open: clickLink,
  hasFocus: () => document.hasFocus(),
  setTimeout: (run, ms) => window.setTimeout(run, ms),
  target: window,
});

let overrides: Partial<DesktopOpenDeps> | null = null;

/** Tests: replace what opening touches; null puts the browser back. */
export function setDesktopOpenDepsForTests(deps: Partial<DesktopOpenDeps> | null): void {
  overrides = deps;
}

/** Hands `link` over, then tells `settled` whether the window lost focus, which an app or a prompt takes. */
function hand(link: string, settled: (left: boolean) => void): void {
  const deps = { ...browserDeps(), ...overrides };
  let blurred = false;
  const onBlur = () => {
    blurred = true;
  };
  deps.target.addEventListener('blur', onBlur);
  show(null);
  deps.open(link);
  deps.setTimeout(() => {
    deps.target.removeEventListener('blur', onBlur);
    settled(blurred || !deps.hasFocus());
  }, NOTHING_OPENED_MS);
}

/**
 * Opens `webUrl` in the desktop app. After NOTHING_OPENED_MS, when the window never lost focus, the
 * "Nothing opened?" toast shows. Returns false when the address can't become a zamu:// link.
 */
export function openInDesktopApp(webUrl: string): boolean {
  track('desktop.open');
  const link = desktopLinkFromWebUrl(webUrl);
  if (!link) return false;
  hand(link, (left) => {
    if (!left) show({ kind: 'nothing-opened' });
  });
  return true;
}

/**
 * Hands over a task address that was opened from outside (task-links.tsx), without a click. Chrome lets one
 * such link through and then drops the next ones until the person clicks or presses a key in the browser,
 * so the toast offers Open, which is that click. When the window lost focus, a message says where the task
 * went and offers to close the tab.
 */
export function handOverToDesktopApp(webUrl: string): void {
  const link = desktopLinkFromWebUrl(webUrl);
  if (!link) return;
  hand(link, (left) => {
    track('desktop.handover', left ? 'sent' : 'nothing-opened');
    show({ kind: left ? 'sent' : 'not-sent', webUrl });
  });
}

// ---- The toast ----------------------------------------------------------------------------------------

type Shown =
  | { kind: 'nothing-opened' }
  /** A handover without a click: it left the page, or nothing opened. */
  | { kind: 'sent' | 'not-sent'; webUrl: string };

let shown: Shown | null = null;
const listeners = new Set<() => void>();

function show(next: Shown | null) {
  if (shown === next) return;
  shown = next;
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function hideNothingOpened() {
  show(null);
}

/** Takes away what a handover left on the page; the toast of "Open in desktop app" stays. */
export function clearHandover() {
  if (shown?.kind === 'sent' || shown?.kind === 'not-sent') show(null);
}

const DISMISS: ToastAction = { label: 'Dismiss', onAction: hideNothingOpened };
const DOWNLOAD: ToastAction = {
  label: 'Get the desktop app',
  href: DESKTOP_DOWNLOAD_URL,
  onAction: hideNothingOpened,
};

export const SENT_TEXT = 'Sent to the desktop app.';
export const NOT_SENT_TEXT = 'Nothing opened? Your browser may need a click first.';

/** What a handover or "Open in desktop app" has to say, at the bottom of the window. Mounted in the root. */
export function DesktopAppToast() {
  const current = useSyncExternalStore(
    subscribe,
    () => shown,
    () => null,
  );
  const inApp = useDesktop() != null;
  if (!current || inApp) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5.5 z-50 flex justify-center px-4">
      {current.kind === 'nothing-opened' ? (
        <Toast
          className="pointer-events-auto"
          timeout={12_000}
          onDismiss={hideNothingOpened}
          action={DOWNLOAD}
          moreActions={[DISMISS]}
        >
          {NOTHING_OPENED_TEXT}
        </Toast>
      ) : (
        <HandoverToast sent={current.kind === 'sent'} webUrl={current.webUrl} />
      )}
    </div>
  );
}

/** Stays until it is dismissed or the person leaves the page: they may come back to this tab much later. */
function HandoverToast({ sent, webUrl }: { sent: boolean; webUrl: string }) {
  const open = () => {
    track('desktop.handover', 'open');
    openInDesktopApp(webUrl);
  };
  if (!sent) {
    return (
      <Toast
        className="pointer-events-auto"
        action={{ label: 'Open in desktop app', onAction: open }}
        moreActions={[DOWNLOAD, DISMISS]}
      >
        {NOT_SENT_TEXT}
      </Toast>
    );
  }
  const closeTab = () => {
    track('desktop.handover', 'close-tab');
    window.close();
  };
  return (
    <Toast
      className="pointer-events-auto"
      action={{ label: 'Open again', onAction: open }}
      moreActions={[
        // Browsers let a page close its tab only while the tab has shown nothing else.
        ...(window.history.length <= 1 ? [{ label: 'Close tab', onAction: closeTab }] : []),
        DISMISS,
      ]}
    >
      {SENT_TEXT}
    </Toast>
  );
}
