import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from '@tanstack/react-router';
import { act, cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installFakeDesktop, uninstallFakeDesktop } from '~/features/desktop/fake-bridge';
import {
  DESKTOP_DOWNLOAD_URL,
  hideNothingOpened,
  NOT_SENT_TEXT,
  SENT_TEXT,
  setDesktopOpenDepsForTests,
} from './desktop-app';
import {
  handOverPageLoad,
  handoverFor,
  type PageLoad,
  resetTaskLinksForTests,
  setTaskLinksInApp,
  TASK_LINKS_KEY,
  TaskLinks,
  taskLinksInApp,
} from './task-links';

// "Open task links in the desktop app": which page loads go to the app, that each goes at most once, and
// what the page shows afterwards. The opener, the timer and the focus are injected.

const ORIGIN = 'https://projects.northwind.test';
const TASK = `${ORIGIN}/w/acme/p/PAY/PAY-142`;
const COMMENT = '70000000-0000-4000-8000-000000000002';
const load = (over: Partial<PageLoad> = {}): PageLoad => ({
  href: TASK,
  referrer: '',
  navigation: 'navigate',
  ...over,
});
const signIn = (target: string) => `${ORIGIN}/signin?redirect=${encodeURIComponent(target)}`;

let opened: string[];
let timers: (() => void)[];
let focused: boolean;

/** The next page load of this tab. */
const nextLoad = (over?: Partial<PageLoad>) => {
  resetTaskLinksForTests();
  handOverPageLoad(load(over));
};

const elapse = () =>
  act(() => {
    for (const run of timers.splice(0)) run();
  });

beforeEach(() => {
  opened = [];
  timers = [];
  focused = true;
  setDesktopOpenDepsForTests({
    open: (link) => opened.push(link),
    hasFocus: () => focused,
    setTimeout: (run) => timers.push(run),
    target: new EventTarget() as unknown as Window,
  });
  setTaskLinksInApp(true);
  resetTaskLinksForTests();
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  setDesktopOpenDepsForTests(null);
  uninstallFakeDesktop();
  hideNothingOpened();
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
});

describe('handoverFor', () => {
  it('takes a fresh load of a task address, from nowhere or from another site', () => {
    expect(handoverFor(load())).toEqual({ url: TASK, signedOut: false });
    expect(handoverFor(load({ referrer: 'https://git.example.com/acme/pay/merge_requests/7' }))).toEqual({
      url: TASK,
      signedOut: false,
    });
  });

  it('keeps the notification, the comment and the fragment', () => {
    const url = `${TASK}?n=${COMMENT}&comment=${COMMENT}#end`;
    expect(handoverFor(load({ href: url }))?.url).toBe(url);
  });

  it.each(['reload', 'back_forward', 'prerender', undefined])('leaves a %s alone', (navigation) => {
    expect(handoverFor(load({ navigation }))).toBeNull();
  });

  it("leaves a page opened from this server's own pages alone", () => {
    expect(handoverFor(load({ referrer: `${ORIGIN}/w/acme/p/PAY` }))).toBeNull();
  });

  it.each(['/', '/w/acme', '/w/acme/p/PAY', '/w/acme/p/PAY/milestones', '/w/acme/inbox', '/signin'])(
    'leaves %s alone',
    (path) => {
      expect(handoverFor(load({ href: `${ORIGIN}${path}` }))).toBeNull();
    },
  );

  it('leaves an address the person asked the browser for alone', () => {
    expect(handoverFor(load({ href: `${TASK}?open=browser` }))).toBeNull();
    expect(handoverFor(load({ href: signIn('/w/acme/p/PAY/PAY-142?open=browser') }))).toBeNull();
  });

  it('reads the task a signed-out visit was for, and only on this server', () => {
    expect(handoverFor(load({ href: signIn('/w/acme/p/PAY/PAY-142?n=1') }))).toEqual({
      url: `${TASK}?n=1`,
      signedOut: true,
    });
    expect(handoverFor(load({ href: signIn('/w/acme') }))).toBeNull();
    expect(handoverFor(load({ href: signIn('https://evil.example/w/acme/p/PAY/PAY-142') }))).toBeNull();
    expect(handoverFor(load({ href: signIn('//evil.example/w/acme/p/PAY/PAY-142') }))).toBeNull();
  });
});

describe('handOverPageLoad', () => {
  it('is off until it is switched on, and remembers the choice in this browser', () => {
    setTaskLinksInApp(false);
    expect(taskLinksInApp()).toBe(false);
    nextLoad();
    expect(opened).toEqual([]);
    setTaskLinksInApp(true);
    expect(localStorage.getItem(TASK_LINKS_KEY)).toBe('1');
    nextLoad();
    expect(opened).toEqual(['zamu://projects.northwind.test/w/acme/p/PAY/PAY-142']);
  });

  it('hands one page load over once', () => {
    handOverPageLoad(load());
    handOverPageLoad(load());
    expect(opened).toHaveLength(1);
  });

  it('never hands over inside the desktop app', () => {
    installFakeDesktop();
    nextLoad();
    nextLoad({ href: signIn('/w/acme/p/PAY/PAY-142') });
    expect(opened).toEqual([]);
  });

  it('hands a signed-out visit over from the sign-in page, and not again after a single sign-on', () => {
    nextLoad({ href: signIn('/w/acme/p/PAY/PAY-142') });
    expect(opened).toHaveLength(1);
    nextLoad({ referrer: 'https://login.example.com/' });
    expect(opened).toHaveLength(1);
    // The next link opened in the same tab is a new visit.
    nextLoad();
    expect(opened).toHaveLength(2);
  });

  it('waits for a tab opened in the background to be looked at', () => {
    const visibility = vi.spyOn(document, 'visibilityState', 'get').mockReturnValue('hidden');
    nextLoad();
    document.dispatchEvent(new Event('visibilitychange'));
    expect(opened).toEqual([]);
    visibility.mockReturnValue('visible');
    document.dispatchEvent(new Event('visibilitychange'));
    document.dispatchEvent(new Event('visibilitychange'));
    expect(opened).toHaveLength(1);
  });
});

describe('<TaskLinks>', () => {
  async function renderApp(path = '/w/acme/p/PAY/PAY-142') {
    const root = createRootRoute({
      component: () => (
        <>
          <Outlet />
          <TaskLinks />
        </>
      ),
    });
    const page = createRoute({ getParentRoute: () => root, path: '$', component: () => <p>page</p> });
    const router = createRouter({
      routeTree: root.addChildren([page]),
      history: createMemoryHistory({ initialEntries: [path] }),
    });
    render(<RouterProvider router={router} />);
    await screen.findByText('page');
    return router;
  }

  it('offers the click the browser wants, and the download, when nothing opened', async () => {
    await renderApp();
    act(() => nextLoad());
    elapse();
    const toast = screen.getByRole('status');
    expect(toast).toHaveTextContent(NOT_SENT_TEXT);
    expect(screen.getByRole('link', { name: 'Get the desktop app' })).toHaveAttribute(
      'href',
      DESKTOP_DOWNLOAD_URL,
    );
    await userEvent.setup().click(screen.getByRole('button', { name: 'Open in desktop app' }));
    expect(opened).toHaveLength(2);
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says where the task went and closes the tab', async () => {
    const close = vi.spyOn(window, 'close').mockImplementation(() => {});
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(1);
    await renderApp();
    act(() => nextLoad());
    focused = false;
    elapse();
    expect(screen.getByRole('status')).toHaveTextContent(SENT_TEXT);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Close tab' }));
    expect(close).toHaveBeenCalledOnce();
  });

  it('leaves Close tab out when the browser would refuse, and goes away with the page', async () => {
    vi.spyOn(window.history, 'length', 'get').mockReturnValue(2);
    const router = await renderApp();
    act(() => nextLoad());
    focused = false;
    elapse();
    expect(screen.getByRole('button', { name: 'Open again' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Close tab' })).toBeNull();
    await act(() => router.navigate({ href: '/w/acme/p/PAY/PAY-1' } as never));
    expect(screen.queryByRole('status')).toBeNull();
    expect(opened).toHaveLength(1);
  });

  it('drops ?open=browser from the address and keeps the rest', async () => {
    window.history.replaceState(null, '', '/w/acme/p/PAY/PAY-142?n=1&open=browser#end');
    await renderApp('/w/acme/p/PAY/PAY-142?n=1&open=browser#end');
    expect(window.location.search).toBe('?n=1');
    expect(window.location.hash).toBe('#end');
  });
});
