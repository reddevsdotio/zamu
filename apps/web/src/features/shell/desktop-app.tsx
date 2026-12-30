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
import { Toast } from '~/ui';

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

/**
 * Opens `webUrl` in the desktop app. After NOTHING_OPENED_MS, when the window never lost focus, the
 * "Nothing opened?" toast shows. Returns false when the address can't become a zamu:// link.
 */
export function openInDesktopApp(webUrl: string): boolean {
  track('desktop.open');
  const link = desktopLinkFromWebUrl(webUrl);
  if (!link) return false;
  const deps = { ...browserDeps(), ...overrides };
  let blurred = false;
  const onBlur = () => {
    blurred = true;
  };
  deps.target.addEventListener('blur', onBlur);
  hideNothingOpened();
  deps.open(link);
  deps.setTimeout(() => {
    deps.target.removeEventListener('blur', onBlur);
    if (!blurred && deps.hasFocus()) showNothingOpened();
  }, NOTHING_OPENED_MS);
  return true;
}

// ---- The toast ----------------------------------------------------------------------------------------

let shown = false;
const listeners = new Set<() => void>();

function emit() {
  for (const listener of listeners) listener();
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function showNothingOpened() {
  shown = true;
  emit();
}

export function hideNothingOpened() {
  if (!shown) return;
  shown = false;
  emit();
}

/** "Nothing opened?" at the bottom of the window (frames 037, 040). Mounted once in the shell. */
export function DesktopAppToast() {
  const isShown = useSyncExternalStore(
    subscribe,
    () => shown,
    () => false,
  );
  const inApp = useDesktop() != null;
  if (!isShown || inApp) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 bottom-5.5 z-50 flex justify-center">
      <Toast
        className="pointer-events-auto"
        timeout={12_000}
        onDismiss={hideNothingOpened}
        action={{ label: 'Dismiss', onAction: hideNothingOpened }}
      >
        {NOTHING_OPENED_TEXT}{' '}
        <a
          href={DESKTOP_DOWNLOAD_URL}
          target="_blank"
          rel="noreferrer"
          onClick={hideNothingOpened}
          className="ml-1.5 rounded-sm font-medium text-bg underline underline-offset-2 outline-none hover:opacity-80 focus-visible:shadow-[var(--focus-ring)]"
        >
          Get the desktop app
        </a>
      </Toast>
    </div>
  );
}
