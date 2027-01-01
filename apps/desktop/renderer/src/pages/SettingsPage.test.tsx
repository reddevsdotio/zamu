import { screen, waitFor, within } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { CheckServerResult } from '../../../src/shared/app-api';
import { createFakeApp, type FakeAppState, LOCAL, NORTHWIND } from '../testing/fake-app';
import { deferred, renderApp } from '../testing/render';

const CHECKS: Record<string, CheckServerResult> = {
  [NORTHWIND.url]: { ok: true, url: NORTHWIND.url, version: '0.14.0' },
  [LOCAL.url]: { ok: true, url: LOCAL.url, version: '0.15.0-dev' },
};

function twoServers(extra: Partial<FakeAppState> = {}, platform: 'mac' | 'win' | 'linux' = 'mac') {
  return createFakeApp({
    servers: [{ ...NORTHWIND }, { ...LOCAL }],
    checks: { ...CHECKS },
    platform,
    ...extra,
  });
}

const row = (name: string) => screen.getByRole('listitem', { name });

afterEach(() => {
  document.documentElement.className = '';
});

describe('settings › servers', () => {
  it('lists the servers with the active one, versions and shortcuts', async () => {
    const api = twoServers();
    renderApp('/settings/servers', api);
    await waitFor(() => expect(row('Northwind')).toHaveTextContent('0.14.0 · ⌘1'));
    expect(within(row('Northwind')).getByText('Active')).toBeInTheDocument();
    expect(within(row('Northwind')).getByText('projects.northwind.test')).toBeInTheDocument();
    await waitFor(() => expect(row('Local')).toHaveTextContent('0.15.0-dev · ⌘2'));
    expect(within(row('Local')).getByText('http://localhost:3000')).toBeInTheDocument();
    expect(within(row('Local')).queryByText('Active')).not.toBeInTheDocument();
    expect(
      screen.getByText('The app shows one server at a time. Switch with ⌘1 to ⌘9, or from your person menu.'),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Servers' })).toHaveAttribute('aria-current', 'page');
  });

  it('writes Ctrl shortcuts outside macOS', async () => {
    const api = twoServers({}, 'win');
    renderApp('/settings/servers', api);
    await waitFor(() => expect(row('Local')).toHaveTextContent('0.15.0-dev · Ctrl+2'));
    expect(document.documentElement.dataset.desktop).toBe('win');
  });

  it('goes back to the active server with the button or Esc', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    const back = await screen.findByRole('button', { name: /Back to Northwind/ });
    await user.keyboard('{Escape}');
    expect(api.calls).toContainEqual(['activate', 'northwind']);
    api.calls.length = 0;
    await user.click(back);
    expect(api.calls).toContainEqual(['activate', 'northwind']);
  });

  it('has no way back when no server is saved', async () => {
    const api = createFakeApp();
    const { user } = renderApp('/settings/servers', api);
    await screen.findByRole('button', { name: /Add a server/ });
    expect(screen.queryByRole('button', { name: /Back to/ })).not.toBeInTheDocument();
    await user.keyboard('{Escape}');
    expect(api.calls.some(([name]) => name === 'activate')).toBe(false);
  });

  it('offers Rename, Copy address and Remove in a row’s menu', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: 'Actions for Local' }));
    const menu = await screen.findByRole('menu');
    expect(
      within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent),
    ).toEqual(['Rename', 'Copy address', 'Remove']);
  });

  it('renames in place: ↵ saves', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: 'Actions for Northwind' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = await screen.findByRole('textbox', { name: 'Server name' });
    expect(field).toHaveValue('Northwind');
    await user.clear(field);
    await user.type(field, 'Northwind Labs{Enter}');
    await waitFor(() => expect(api.calls).toContainEqual(['renameServer', 'northwind', 'Northwind Labs']));
    expect(await screen.findByRole('listitem', { name: 'Northwind Labs' })).toBeInTheDocument();
    expect(screen.queryByRole('textbox', { name: 'Server name' })).not.toBeInTheDocument();
  });

  it('renames in place: Esc cancels and stays on the page', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: 'Actions for Northwind' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Rename' }));
    const field = await screen.findByRole('textbox', { name: 'Server name' });
    await user.type(field, ' Labs');
    await user.keyboard('{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Server name' })).not.toBeInTheDocument();
    expect(api.calls.some(([name]) => name === 'renameServer' || name === 'activate')).toBe(false);
    expect(row('Northwind')).toBeInTheDocument();
  });

  it('copies a server’s address', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    await user.click(await screen.findByRole('button', { name: 'Actions for Local' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Copy address' }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith('http://localhost:3000'));
  });

  it('removes a server after the confirm, with ⌘↵', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: 'Actions for Local' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const dialog = await screen.findByRole('alertdialog', { name: 'Remove Local?' });
    expect(dialog).toHaveTextContent(
      'You’ll be signed out of http://localhost:3000 on this computer. Nothing on the server changes, and you can add it again later.',
    );
    expect(within(dialog).getByRole('button', { name: /Cancel/ })).toHaveFocus();
    await user.keyboard('{Control>}{Enter}{/Control}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(api.calls).toContainEqual(['removeServer', 'local']);
    await waitFor(() => expect(screen.queryByRole('listitem', { name: 'Local' })).not.toBeInTheDocument());
  });

  it('keeps the server when the confirm is closed with Esc, and stays on the page', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: 'Actions for Local' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    await screen.findByRole('alertdialog');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument());
    expect(api.calls.some(([name]) => name === 'removeServer' || name === 'activate')).toBe(false);
  });

  it('removes with the Remove button', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: 'Actions for Local' }));
    await user.click(await screen.findByRole('menuitem', { name: 'Remove' }));
    const dialog = await screen.findByRole('alertdialog');
    await user.click(within(dialog).getByRole('button', { name: /^Remove/ }));
    await waitFor(() => expect(api.calls).toContainEqual(['removeServer', 'local']));
  });

  it('adds a server from the last row after checking it', async () => {
    const check = deferred<CheckServerResult>();
    const api = twoServers({}, 'mac');
    const original = api.checkServer;
    api.checkServer = (address) =>
      address === 'zamu.side-projects.test' ? check.promise : original(address);
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: /Add a server/ }));
    const field = screen.getByRole('textbox', { name: 'Server address' });
    expect(field).toHaveFocus();
    await user.type(field, 'zamu.side-projects.test{Enter}');
    expect(await screen.findByRole('button', { name: /Checking…/ })).toBeInTheDocument();
    check.resolve({ ok: true, url: 'https://zamu.side-projects.test', version: '0.14.0' });
    expect(await screen.findByRole('listitem', { name: 'zamu.side-projects.test' })).toBeInTheDocument();
    expect(api.calls).toContainEqual(['addServer', { url: 'https://zamu.side-projects.test' }]);
    expect(api.calls.some(([name]) => name === 'activate')).toBe(false);
    expect(screen.getByRole('button', { name: /Add a server/ })).toBeInTheDocument();
  });

  it('says why an added address was refused', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: /Add a server/ }));
    await user.type(screen.getByRole('textbox', { name: 'Server address' }), 'nope.test{Enter}');
    expect(await screen.findByRole('alert')).toHaveTextContent('Can’t reach nope.test.');
    expect(api.calls.some(([name]) => name === 'addServer')).toBe(false);
  });

  it('closes the add row with Esc without leaving the page', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(await screen.findByRole('button', { name: /Add a server/ }));
    await user.type(screen.getByRole('textbox', { name: 'Server address' }), 'x{Escape}');
    expect(screen.queryByRole('textbox', { name: 'Server address' })).not.toBeInTheDocument();
    expect(api.calls.some(([name]) => name === 'activate')).toBe(false);
  });

  it('switches to General in the page', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings/servers', api);
    await user.click(screen.getByRole('link', { name: 'General' }));
    expect(await screen.findByRole('heading', { name: 'General' })).toBeInTheDocument();
    expect(window.location.pathname).toBe('/settings');
  });
});

describe('settings › general', () => {
  it('shows each setting as saved', async () => {
    const api = twoServers();
    renderApp('/settings', api);
    expect(await screen.findByRole('switch', { name: 'Desktop notifications' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Keep running when the window closes' })).toBeChecked();
    expect(screen.getByRole('switch', { name: 'Open at login' })).not.toBeChecked();
    expect(screen.getByRole('radio', { name: 'System' })).toBeChecked();
    expect(
      screen.getByText(/Zamu stays in the menu bar and keeps notifying. Quit from its menu, or with ⌘Q./),
    ).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'General' })).toHaveAttribute('aria-current', 'page');
  });

  it('names the tray and Ctrl+Q outside macOS', async () => {
    const api = twoServers({}, 'linux');
    renderApp('/settings', api);
    expect(
      await screen.findByText(
        'Zamu stays in the tray and keeps notifying. Quit from its menu, or with Ctrl+Q.',
      ),
    ).toBeInTheDocument();
    expect(screen.getByText('Start Zamu in the tray when you log in.')).toBeInTheDocument();
  });

  it('saves a switch as it changes', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings', api);
    await user.click(await screen.findByRole('switch', { name: 'Open at login' }));
    await waitFor(() => expect(api.calls).toContainEqual(['setSettings', { openAtLogin: true }]));
    expect(screen.getByRole('switch', { name: 'Open at login' })).toBeChecked();
  });

  it('puts a switch back when saving fails', async () => {
    const api = twoServers();
    api.setSettings = () => Promise.reject(new Error('no'));
    const { user } = renderApp('/settings', api);
    await user.click(await screen.findByRole('switch', { name: 'Desktop notifications' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('That setting couldn’t be saved. Try again.');
    expect(screen.getByRole('switch', { name: 'Desktop notifications' })).toBeChecked();
  });

  it('applies and saves the theme', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings', api);
    await user.click(await screen.findByRole('radio', { name: 'Dark' }));
    await waitFor(() => expect(api.calls).toContainEqual(['setSettings', { theme: 'dark' }]));
    expect(document.documentElement).toHaveClass('dark');
    await user.click(screen.getByRole('radio', { name: 'System' }));
    await waitFor(() => expect(document.documentElement).not.toHaveClass('dark'));
    expect(document.documentElement).not.toHaveClass('light');
  });

  it('starts in the saved theme', async () => {
    const api = createFakeApp({
      settings: { notifications: true, keepRunning: true, openAtLogin: false, theme: 'light' },
    });
    renderApp('/settings', api);
    await waitFor(() => expect(document.documentElement).toHaveClass('light'));
  });

  it('says when the app last checked for updates and checks again', async () => {
    const api = twoServers();
    const { user } = renderApp('/settings', api);
    expect(
      await screen.findByText(
        (_, element) =>
          element?.textContent ===
          'Zamu 0.14.0 is up to date. Checked 2 hours ago; the app checks every 6 hours.',
      ),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Check for updates' }));
    expect(api.calls).toContainEqual(['checkForUpdates']);
  });

  it('hides Check for updates when a package manager updates the app', async () => {
    const api = twoServers({
      update: { state: 'disabled', disabledReason: 'flatpak', current: '0.14.0', checkedAt: null },
    });
    renderApp('/settings', api);
    expect(await screen.findByText(/updates through your package manager/)).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Check for updates' })).not.toBeInTheDocument();
    expect(screen.queryByText(/Installed from Flathub or a .deb\?/)).not.toBeInTheDocument();
  });

  it('mentions Linux packages on Linux only', async () => {
    const { unmount } = renderApp('/settings', twoServers({}, 'linux'));
    expect(await screen.findByText(/Installed from Flathub or a .deb\?/)).toBeInTheDocument();
    unmount();
    renderApp('/settings', twoServers({}, 'win'));
    await screen.findByRole('button', { name: 'Check for updates' });
    expect(screen.queryByText(/Installed from Flathub or a .deb\?/)).not.toBeInTheDocument();
  });

  it('offers a restart once an update is ready', async () => {
    const api = twoServers({
      update: { state: 'ready', version: '0.15.0', current: '0.14.0', checkedAt: '2026-11-28T11:00:00.000Z' },
    });
    const { user } = renderApp('/settings', api);
    await user.click(await screen.findByRole('button', { name: 'Restart now' }));
    expect(api.calls).toContainEqual(['restartToUpdate']);
  });
});
