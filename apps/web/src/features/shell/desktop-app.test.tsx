import { act, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { installFakeDesktop, uninstallFakeDesktop } from '~/features/desktop/fake-bridge';
import {
  DESKTOP_DOWNLOAD_URL,
  DesktopAppToast,
  hideNothingOpened,
  NOTHING_OPENED_MS,
  NOTHING_OPENED_TEXT,
  openInDesktopApp,
  setDesktopOpenDepsForTests,
} from './desktop-app';

// "Open in desktop app" (frames 035–040): the zamu:// link goes to the browser, and two seconds later the
// toast offers the download only when the window kept its focus. The timer and the focus are injected.

let opened: string[];
let timers: { run: () => void; ms: number }[];
let focused: boolean;
const target = new EventTarget() as unknown as Window;

beforeEach(() => {
  opened = [];
  timers = [];
  focused = true;
  setDesktopOpenDepsForTests({
    open: (link) => opened.push(link),
    hasFocus: () => focused,
    setTimeout: (run, ms) => timers.push({ run, ms }),
    target,
  });
});

afterEach(() => {
  setDesktopOpenDepsForTests(null);
  uninstallFakeDesktop();
  act(() => hideNothingOpened());
});

const elapse = () =>
  act(() => {
    for (const timer of timers.splice(0)) timer.run();
  });

describe('open in desktop app', () => {
  it('hands over the zamu:// link of the address, query kept', () => {
    openInDesktopApp('http://localhost:3000/w/acme/p/PAY/PAY-142?n=1');
    expect(opened).toEqual(['zamu://localhost:3000/w/acme/p/PAY/PAY-142?n=1']);
  });

  it('shows the toast after 2 s when the page kept its focus, with the download link and Dismiss', async () => {
    render(<DesktopAppToast />);
    expect(openInDesktopApp('https://projects.northwind.test/w/acme/p/PAY/PAY-142')).toBe(true);
    expect(opened).toEqual(['zamu://projects.northwind.test/w/acme/p/PAY/PAY-142']);
    expect(timers.map((timer) => timer.ms)).toEqual([NOTHING_OPENED_MS]);
    expect(NOTHING_OPENED_MS).toBe(2_000);
    expect(screen.queryByText(NOTHING_OPENED_TEXT, { exact: false })).toBeNull();
    elapse();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Nothing opened? The desktop app may not be installed.',
    );
    expect(screen.getByRole('link', { name: 'Get the desktop app' })).toHaveAttribute(
      'href',
      DESKTOP_DOWNLOAD_URL,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('stays quiet when the window lost focus to the app', () => {
    render(<DesktopAppToast />);
    openInDesktopApp('https://projects.northwind.test/w/acme/p/PAY/PAY-142');
    target.dispatchEvent(new Event('blur'));
    elapse();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('stays quiet when the page no longer has focus', () => {
    render(<DesktopAppToast />);
    openInDesktopApp('https://projects.northwind.test/w/acme/p/PAY/PAY-142');
    focused = false;
    elapse();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('never shows the toast inside the desktop app', () => {
    installFakeDesktop();
    render(<DesktopAppToast />);
    openInDesktopApp('https://projects.northwind.test/w/acme/p/PAY/PAY-142');
    elapse();
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('opens nothing for an address that is not http(s)', () => {
    expect(openInDesktopApp('mailto:ana@example.com')).toBe(false);
    expect(opened).toEqual([]);
  });
});
