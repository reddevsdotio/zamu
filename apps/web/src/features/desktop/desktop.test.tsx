import { act, render, renderHook, screen } from '@testing-library/react';
import { renderToString } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  DESKTOP_CHROME_CSS,
  DesktopChrome,
  desktopKey,
  getDesktopBridge,
  UPDATE_DISMISSED_KEY,
  useDesktop,
  useReportWorkspace,
  useUpdateReady,
} from '.';
import { installFakeDesktop, uninstallFakeDesktop } from './fake-bridge';

// The web app's side of Zamu for desktop against a fake window.zamuDesktop: reading the bridge without
// breaking hydration, the update card's state, the workspace report and the window chrome's rules.

beforeEach(() => {
  window.sessionStorage.clear();
});

afterEach(() => {
  uninstallFakeDesktop();
});

function Probe() {
  const desktop = useDesktop();
  return <p>{desktop ? `desktop ${desktop.platform}` : 'browser'}</p>;
}

describe('useDesktop', () => {
  it('is null in a browser', () => {
    expect(getDesktopBridge()).toBeNull();
    render(<Probe />);
    expect(screen.getByText('browser')).toBeInTheDocument();
  });

  it('returns the bridge inside the app', () => {
    installFakeDesktop({ platform: 'win' });
    render(<Probe />);
    expect(screen.getByText('desktop win')).toBeInTheDocument();
  });

  it('renders as a browser on the server, so hydration sees the same markup', () => {
    installFakeDesktop();
    expect(renderToString(<Probe />)).toBe('<p>browser</p>');
  });
});

describe('desktopKey', () => {
  it('reads ⌘ on macOS and Ctrl+ on Windows and Linux', () => {
    expect(desktopKey('mac', '2')).toBe('⌘2');
    expect(desktopKey('win', ',')).toBe('Ctrl+,');
    expect(desktopKey('linux', '9')).toBe('Ctrl+9');
  });
});

describe('useUpdateReady', () => {
  it('stays empty without a bridge', () => {
    const { result } = renderHook(() => useUpdateReady(null));
    expect(result.current.version).toBeNull();
    result.current.restart();
    result.current.dismiss();
    expect(window.sessionStorage.getItem(UPDATE_DISMISSED_KEY)).toBeNull();
  });

  it('shows the version once the app reports a download, and Restart now asks the app to restart', () => {
    const desktop = installFakeDesktop();
    const { result, unmount } = renderHook(() => useUpdateReady(desktop.bridge));
    expect(result.current.version).toBeNull();
    expect(desktop.listenerCount()).toBe(1);
    act(() => desktop.fireUpdate('0.15.0'));
    expect(result.current.version).toBe('0.15.0');
    result.current.restart();
    expect(desktop.calls).toContainEqual(['restartToUpdate']);
    unmount();
    expect(desktop.listenerCount()).toBe(0);
  });

  it('On next launch hides it for the session; a newer version shows again', () => {
    const desktop = installFakeDesktop();
    const first = renderHook(() => useUpdateReady(desktop.bridge));
    act(() => desktop.fireUpdate('0.15.0'));
    act(() => first.result.current.dismiss());
    expect(first.result.current.version).toBeNull();
    expect(window.sessionStorage.getItem(UPDATE_DISMISSED_KEY)).toBe('0.15.0');
    first.unmount();

    // A reload (or a server switch) in the same window: the app reports the same download again.
    const second = renderHook(() => useUpdateReady(desktop.bridge));
    act(() => desktop.fireUpdate('0.15.0'));
    expect(second.result.current.version).toBeNull();
    act(() => desktop.fireUpdate('0.15.1'));
    expect(second.result.current.version).toBe('0.15.1');
    expect(desktop.calls).not.toContainEqual(['restartToUpdate']);
  });
});

describe('useReportWorkspace', () => {
  it('reports the slug on every route change inside /w/<slug>/ and nothing elsewhere', () => {
    const desktop = installFakeDesktop();
    const { rerender } = renderHook(({ path }) => useReportWorkspace(desktop.bridge, path), {
      initialProps: { path: '/w/acme' },
    });
    rerender({ path: '/w/acme/inbox' });
    rerender({ path: '/w/acme/inbox' });
    rerender({ path: '/w/globex/p/PAY' });
    rerender({ path: '/welcome' });
    rerender({ path: '/w/n%C3%BCrnberg/p/PAY/PAY-1' });
    expect(desktop.calls).toEqual([
      ['workspaceChanged', 'acme'],
      ['workspaceChanged', 'acme'],
      ['workspaceChanged', 'globex'],
      ['workspaceChanged', 'nürnberg'],
    ]);
  });

  it('does nothing without a bridge', () => {
    expect(() => renderHook(() => useReportWorkspace(null, '/w/acme'))).not.toThrow();
  });
});

describe('window chrome', () => {
  it('keys every rule on html[data-desktop] and leaves Linux alone', () => {
    const selectors = DESKTOP_CHROME_CSS.split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => line.slice(0, line.indexOf('{')));
    expect(selectors.length).toBeGreaterThan(0);
    for (const selector of selectors) expect(selector).toMatch(/^html(\[data-desktop=|:is\(\[data-desktop=)/);
    expect(DESKTOP_CHROME_CSS).not.toContain("'linux'");
    // Drag areas, everything pressable cut out of them, the macOS sidebar top and the Windows padding.
    expect(DESKTOP_CHROME_CSS).toContain('[data-window-drag] { display: block; -webkit-app-region: drag;');
    expect(DESKTOP_CHROME_CSS).toMatch(/button, input.*\{ -webkit-app-region: no-drag;/);
    expect(DESKTOP_CHROME_CSS).toContain("html[data-desktop='mac'] [data-window-drag='sidebar'] {");
    expect(DESKTOP_CHROME_CSS).toContain(
      "html[data-desktop='win'] [data-view-header] { padding-right: 150px; }",
    );
    // No colour literals: the chrome only moves things.
    expect(DESKTOP_CHROME_CSS).not.toMatch(/#[0-9a-f]{3,8}\b|rgb|oklch|hsl/i);
  });

  it('puts the rules in one style element in <head>', () => {
    render(
      <>
        <DesktopChrome />
        <DesktopChrome />
      </>,
    );
    const styles = [...document.head.querySelectorAll('style')].filter((style) =>
      style.textContent?.includes('app-region'),
    );
    expect(styles).toHaveLength(1);
  });
});
