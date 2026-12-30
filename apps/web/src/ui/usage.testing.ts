// Test helper: the usage events the interface writes while a test runs.
import { onTestFinished } from 'vitest';
import { setActiveTracker } from '~/features/usage/track';

export type RecordedEvent = readonly [name: string, value: string | null];

/** Records interface events from here to the end of the test. The array grows as events are written. */
export function recordUsage(): RecordedEvent[] {
  const events: RecordedEvent[] = [];
  setActiveTracker({
    page: () => null,
    trackUi: (name, value) => events.push([name, value]),
    forget: () => {},
  });
  onTestFinished(() => setActiveTracker(null));
  return events;
}
