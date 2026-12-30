// How the kit reports its own use (M11). Tabs, SegmentedControl, Menu, Dialog and the Sidebar take an
// optional `usage`: the name of an interface event in packages/contracts/src/usage.ts. With it the
// component records a selection or an open itself; without it nothing is recorded. The types below let a
// component take only the events that fit it, so a wrong name is a type error.
import type { UsageUiEventName, UsageUiEventValue } from '@zamu/contracts';
import { useEffect, useRef } from 'react';
import { trackKnown } from '~/features/usage/track';

/** Events with an `open` value: what a menu reports when it opens, next to one value per item. */
export type MenuUsageName = {
  [N in UsageUiEventName]: 'open' extends UsageUiEventValue<N> ? N : never;
}[UsageUiEventName];

/** Events without a value: what a dialog reports when it opens. */
export type DialogUsageName = {
  [N in UsageUiEventName]: [UsageUiEventValue<N>] extends [never] ? N : never;
}[UsageUiEventName];

/** Records once that the calling component came up. Nothing without a name. */
export function useReportOpen(name: UsageUiEventName | undefined, value?: string): void {
  // Strict mode runs effects twice; the ref keeps that one event.
  const reported = useRef(false);
  useEffect(() => {
    if (!name || reported.current) return;
    reported.current = true;
    trackKnown(name, value);
  }, [name, value]);
}

/** useReportOpen() as an element, for content that only mounts inside a popover. Draws nothing. */
export function ReportOpen({ name, value }: { name: UsageUiEventName; value?: string }): null {
  useReportOpen(name, value);
  return null;
}
