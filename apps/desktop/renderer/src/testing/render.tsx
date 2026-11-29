// Renders the app at one of its pages with a fake window.zamuApp and a fixed clock.

import { render } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { App } from '../App';
import type { FakeApp } from './fake-app';

/** 2026-11-28 12:00 UTC: the tests' "now". */
export const NOW = Date.parse('2026-11-28T12:00:00.000Z');

export function renderApp(path: string, api: FakeApp, options: { tickMs?: number } = {}) {
  window.history.replaceState(null, '', path);
  const user = userEvent.setup();
  const result = render(<App api={api} now={() => NOW} tickMs={options.tickMs ?? 60_000} />);
  return { ...result, user };
}

/** A promise a test settles by hand, to hold a call open ("Checking…"). */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}
