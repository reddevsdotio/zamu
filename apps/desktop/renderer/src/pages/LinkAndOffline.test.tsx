import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { OfflineState } from '../../../src/shared/app-api';
import { createFakeApp, LOCAL, NORTHWIND } from '../testing/fake-app';
import { NOW, renderApp } from '../testing/render';

const LINK = { url: 'zamu://zamu.side-projects.test/w/side/p/SP/SP-12', host: 'zamu.side-projects.test' };

describe('link prompt', () => {
  it('shows the link and its server', async () => {
    const api = createFakeApp({ link: LINK });
    renderApp('/link', api);
    expect(screen.getByRole('heading', { name: 'Open a link from another server?' })).toBeInTheDocument();
    expect(await screen.findByText(LINK.url)).toBeInTheDocument();
    expect(screen.getByText('Server: zamu.side-projects.test')).toBeInTheDocument();
    expect(screen.getByText('Only add servers you trust: the app shows their pages.')).toBeInTheDocument();
  });

  it('adds and opens with ↵', async () => {
    const api = createFakeApp({
      link: LINK,
      checks: { [LINK.host]: { ok: true, url: 'https://zamu.side-projects.test', version: '0.14.0' } },
    });
    const { user } = renderApp('/link', api);
    await screen.findByText(LINK.url);
    await user.keyboard('{Enter}');
    expect(api.calls.filter(([name]) => name === 'acceptLink')).toHaveLength(1);
  });

  it('presses Add and open once when the button has focus', async () => {
    const api = createFakeApp({ link: LINK });
    const { user } = renderApp('/link', api);
    const button = await screen.findByRole('button', { name: /Add and open/ });
    button.focus();
    await user.keyboard('{Enter}');
    await waitFor(() => expect(api.calls.filter(([name]) => name === 'acceptLink')).toHaveLength(1));
  });

  it('says why the server can’t be added', async () => {
    const api = createFakeApp({
      link: LINK,
      checks: { [LINK.host]: { ok: false, reason: 'too-old', version: '0.12.1' } },
    });
    const { user } = renderApp('/link', api);
    await user.click(await screen.findByRole('button', { name: /Add and open/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'zamu.side-projects.test runs Zamu 0.12.1. This app needs 0.14.0 or later.',
    );
  });

  it('opens the link in the browser instead', async () => {
    const api = createFakeApp({ link: LINK });
    const { user } = renderApp('/link', api);
    await user.click(await screen.findByRole('button', { name: 'Open in browser instead' }));
    expect(api.calls).toContainEqual(['openLinkInBrowser']);
  });

  it('cancels with Esc or the button', async () => {
    const api = createFakeApp({ link: LINK });
    const { user } = renderApp('/link', api);
    await screen.findByText(LINK.url);
    await user.keyboard('{Escape}');
    expect(api.calls).toContainEqual(['dismissLink']);
    api.calls.length = 0;
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(api.calls).toContainEqual(['dismissLink']);
  });

  it('says so when no link is waiting', async () => {
    const api = createFakeApp();
    renderApp('/link', api);
    expect(await screen.findByText(/The link isn’t waiting any more/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Add and open/ })).not.toBeInTheDocument();
  });
});

const OFFLINE: OfflineState = {
  server: { ...NORTHWIND },
  lastOkAt: new Date(NOW - 12 * 60_000).toISOString(),
  nextRetryAt: new Date(NOW + 24_000).toISOString(),
};

describe('offline', () => {
  it('names the server, when it last answered and the next try', async () => {
    const api = createFakeApp({ servers: [{ ...NORTHWIND }, { ...LOCAL }], offline: OFFLINE });
    renderApp('/offline', api);
    expect(await screen.findByRole('heading', { name: 'Can’t reach Northwind' })).toBeInTheDocument();
    expect(
      screen.getByText(
        'projects.northwind.test last answered 12 minutes ago. Your work is safe on the server; this window waits for it.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'Trying again in 24 seconds. Notifications wait until it answers.',
    );
    expect(await screen.findByRole('button', { name: /Switch to Local/ })).toHaveTextContent('⌘2');
  });

  it('tries again with ↵ and with the button', async () => {
    const api = createFakeApp({ servers: [{ ...NORTHWIND }], offline: OFFLINE });
    const { user } = renderApp('/offline', api);
    await screen.findByRole('heading', { name: 'Can’t reach Northwind' });
    await user.keyboard('{Enter}');
    expect(api.calls).toContainEqual(['retryNow']);
    api.calls.length = 0;
    await user.click(screen.getByRole('button', { name: /Try again/ }));
    expect(api.calls).toContainEqual(['retryNow']);
  });

  it('switches to the other server and opens the app settings', async () => {
    const api = createFakeApp({ servers: [{ ...NORTHWIND }, { ...LOCAL }], offline: OFFLINE });
    const { user } = renderApp('/offline', api);
    await user.click(await screen.findByRole('button', { name: /Switch to Local/ }));
    expect(api.calls).toContainEqual(['activate', 'local']);
    await user.click(screen.getByRole('button', { name: 'App settings' }));
    expect(await screen.findByRole('heading', { name: 'General' })).toBeInTheDocument();
  });

  it('has no switch when no other server is saved', async () => {
    const api = createFakeApp({ servers: [{ ...NORTHWIND }], offline: OFFLINE });
    renderApp('/offline', api);
    await screen.findByRole('heading', { name: 'Can’t reach Northwind' });
    expect(screen.queryByRole('button', { name: /Switch to/ })).not.toBeInTheDocument();
  });

  it('says when the server never answered in this run', async () => {
    const api = createFakeApp({
      servers: [{ ...LOCAL }],
      offline: { ...OFFLINE, server: { ...LOCAL }, lastOkAt: null },
    });
    renderApp('/offline', api);
    expect(
      await screen.findByText(/http:\/\/localhost:3000 hasn’t answered since the app opened./),
    ).toBeInTheDocument();
  });

  it('says it is back online once the server answers', async () => {
    const api = createFakeApp({ servers: [{ ...NORTHWIND }], offline: OFFLINE });
    renderApp('/offline', api, { tickMs: 20 });
    await screen.findByRole('heading', { name: 'Can’t reach Northwind' });
    api.state.offline = null;
    expect(await screen.findByRole('heading', { name: 'Back online' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Northwind answered. Loading where you were…');
    expect(screen.getByRole('button', { name: /Try again/ })).toBeDisabled();
  });
});
