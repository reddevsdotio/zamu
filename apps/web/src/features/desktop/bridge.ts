// The web app inside Zamu for desktop (M9 R2). The app's preload script exposes window.zamuDesktop on the
// active server's pages (packages/contracts desktop.ts); in a browser it is missing. useDesktop() reads it
// without breaking hydration: the server and the hydrating render see null, the browser's next render sees
// the bridge, so markup that depends on it never differs between the server's HTML and the first render.

import type { DesktopPlatform, ZamuDesktopBridge } from '@zamu/contracts';
import { useSyncExternalStore } from 'react';

/** The bridge, or null in a browser and on the server. */
export function getDesktopBridge(): ZamuDesktopBridge | null {
  if (typeof window === 'undefined') return null;
  return window.zamuDesktop ?? null;
}

// The preload exposes the bridge before the page's scripts run and never removes it: nothing to watch.
const subscribe = () => () => {};

/** The desktop app's bridge, or null in a browser. Null on the server and while hydrating. */
export function useDesktop(): ZamuDesktopBridge | null {
  return useSyncExternalStore(subscribe, getDesktopBridge, () => null);
}

/**
 * A key hint for the desktop app's own keys, which the app menu handles (⌘1 to ⌘9, ⌘,). macOS reads
 * ⌘, Windows and Linux Ctrl+.
 */
export function desktopKey(platform: DesktopPlatform, key: string): string {
  return platform === 'mac' ? `⌘${key}` : `Ctrl+${key}`;
}
