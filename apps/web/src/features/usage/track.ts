// The one entry point for the rest of the app (M11): track() for a part of a page, usageHeaders() for
// API calls. Both do nothing until <UsageCapture> has started a tracker, which it only does while the
// server records usage. No React and no screens in here, so the kit (~/ui), the palette's registry and
// lib/orpc.ts can import it:
//
//   import { track } from '~/features/usage/track';
//   track('tasks.view', 'board');
//   track('tasks.search');
//
// The page (route pattern, project and task key) is added here. Call track() before an action that
// navigates, or the event lands on the page it leads to.
import {
  isUsageUiValue,
  USAGE_CLIENT_HEADER,
  USAGE_ROUTE_HEADER,
  type UsageUiEventName,
  type UsageUiEventValue,
  UsageVersion,
} from '@zamu/contracts';
import { getDesktopBridge } from '~/features/desktop/bridge';
import type { UsagePage } from './page';

export interface ActiveTracker {
  /** The page on screen, or the one being opened. */
  page(): UsagePage | null;
  trackUi(name: UsageUiEventName, value: string | null): void;
  /** Drops what waits for a workspace and stops recording the page that is open in it. */
  forget(workspace: string): void;
}

let active: ActiveTracker | null = null;

/** Set by the tracker when it starts and stops. */
export function setActiveTracker(tracker: ActiveTracker | null): void {
  active = tracker;
}

/** The value argument of an event: required for one with values, absent for one without. */
type ValueOf<N extends UsageUiEventName> = [UsageUiEventValue<N>] extends [never]
  ? []
  : [value: UsageUiEventValue<N>];

/** Records that a part of the page was used. A wrong name or value is a type error. */
export function track<N extends UsageUiEventName>(name: N, ...value: ValueOf<N>): void {
  trackKnown(name, value[0]);
}

/**
 * track() for a value only known at run time (the key of a tab, the keys of a shortcut). A value the
 * event does not list is left out, so nothing a person typed can slip in, and one wrong value does not
 * make the server refuse the batch it is in.
 */
export function trackKnown(name: UsageUiEventName, value?: string | null): void {
  if (active && isUsageUiValue(name, value)) active.trackUi(name, value ?? null);
}

/**
 * Call it once the person has left or deleted a workspace, before leaving its pages. The server would
 * refuse what is still waiting for that workspace, and the browser logs every refused request.
 */
export function forgetWorkspace(workspace: string): void {
  active?.forget(workspace);
}

/** USAGE_CLIENT_HEADER's value: the browser, or Zamu for desktop with its version. */
export function usageClient(): string {
  const desktop = getDesktopBridge();
  if (!desktop) return 'browser';
  return UsageVersion.safeParse(desktop.version).success ? `desktop/${desktop.version}` : 'desktop';
}

/** The headers an API call carries: which page made it, in which client. None while usage is off. */
export function usageHeaders(): Record<string, string> {
  if (!active) return {};
  const route = active.page()?.route;
  return { [USAGE_CLIENT_HEADER]: usageClient(), ...(route ? { [USAGE_ROUTE_HEADER]: route } : {}) };
}
