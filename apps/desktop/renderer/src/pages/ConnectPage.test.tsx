import { screen, waitFor } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import type { CheckServerResult } from '../../../src/shared/app-api';
import { createFakeApp, LOCAL, NORTHWIND } from '../testing/fake-app';
import { deferred, renderApp } from '../testing/render';

const FOUND: CheckServerResult = { ok: true, url: 'https://projects.northwind.test', version: '0.14.0' };

describe('first launch', () => {
  it('asks for the address with its help and the app version', async () => {
    const api = createFakeApp();
    renderApp('/', api);
    expect(screen.getByRole('heading', { name: 'Add your Zamu server' })).toBeInTheDocument();
    const address = screen.getByRole('textbox', { name: 'Server address' });
    expect(address).toHaveFocus();
    expect(address).toHaveAccessibleDescription(
      'The address you open Zamu at in a browser. https:// is added for you; http:// only for localhost.',
    );
    expect(screen.getByRole('textbox', { name: 'Name optional' })).toHaveAttribute(
      'placeholder',
      'Taken from the address',
    );
    expect(
      screen.getByText('Zamu for desktop 0.14.0 · Only add servers you trust: the app shows their pages.'),
    ).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Cancel/ })).not.toBeInTheDocument();
  });

  it('shows Checking… while the server is asked, with the address read-only', async () => {
    const check = deferred<CheckServerResult>();
    const api = createFakeApp({}, { checkServer: () => check.promise });
    const { user } = renderApp('/', api);
    await user.type(
      screen.getByRole('textbox', { name: 'Server address' }),
      'projects.northwind.test{Enter}',
    );
    expect(await screen.findByRole('button', { name: /Checking…/ })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('textbox', { name: 'Server address' })).toHaveAttribute('readonly');
    check.resolve({ ok: false, reason: 'unreachable' });
    expect(await screen.findByRole('button', { name: 'Add server' })).toBeEnabled();
  });

  it('says when the address answers but is not a Zamu server', async () => {
    const api = createFakeApp({ checks: { 'projects.northwind.test': { ok: false, reason: 'not-zamu' } } });
    const { user } = renderApp('/', api);
    const address = screen.getByRole('textbox', { name: 'Server address' });
    await user.type(address, 'projects.northwind.test{Enter}');
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent(
      'projects.northwind.test answers, but it isn’t a Zamu server. Check the address: it’s the one you sign in at.',
    );
    expect(address).toHaveAttribute('aria-invalid', 'true');
    expect(api.calls.some(([name]) => name === 'addServer')).toBe(false);
  });

  it('says when the server can’t be reached, naming the host as typed', async () => {
    const api = createFakeApp();
    const { user } = renderApp('/', api);
    await user.type(
      screen.getByRole('textbox', { name: 'Server address' }),
      'https://projects.nortwind.test/{Enter}',
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Can’t reach projects.nortwind.test. Check the spelling and your connection, or ask whoever runs the server.',
    );
  });

  it('says when the server is too old, with its version', async () => {
    const api = createFakeApp({
      checks: { 'projects.northwind.test': { ok: false, reason: 'too-old', version: '0.11.0' } },
    });
    const { user } = renderApp('/', api);
    await user.type(
      screen.getByRole('textbox', { name: 'Server address' }),
      'projects.northwind.test{Enter}',
    );
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'projects.northwind.test runs Zamu 0.11.0. This app needs 0.13.0 or later. Ask whoever runs the server to update it; the browser keeps working meanwhile.',
    );
  });

  it('clears the message once the address changes', async () => {
    const api = createFakeApp();
    const { user } = renderApp('/', api);
    const address = screen.getByRole('textbox', { name: 'Server address' });
    await user.type(address, 'nope.test{Enter}');
    await screen.findByRole('alert');
    await user.type(address, 'x');
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it('asks for an address when the field is empty', async () => {
    const api = createFakeApp();
    const { user } = renderApp('/', api);
    await user.click(screen.getByRole('button', { name: 'Add server' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Enter the address you open Zamu at in a browser.',
    );
    expect(api.calls.some(([name]) => name === 'checkServer')).toBe(false);
  });

  it('saves a found server with its name and opens it', async () => {
    const api = createFakeApp({ checks: { 'projects.northwind.test': FOUND } });
    const { user } = renderApp('/', api);
    await user.type(screen.getByRole('textbox', { name: 'Server address' }), 'projects.northwind.test');
    // ↵ in the name field submits too.
    await user.type(screen.getByRole('textbox', { name: 'Name optional' }), 'Northwind{Enter}');
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Found projects.northwind.test · Zamu 0.14.0. Opening its sign-in page…',
    );
    expect(screen.getByRole('button', { name: 'Connected' })).toBeDisabled();
    await waitFor(() => expect(api.calls).toContainEqual(['activate', 's1']));
    expect(api.calls).toContainEqual([
      'addServer',
      { url: 'https://projects.northwind.test', name: 'Northwind' },
    ]);
  });

  it('leaves the name to the app when none is typed', async () => {
    const api = createFakeApp({ checks: { 'projects.northwind.test': FOUND } });
    const { user } = renderApp('/', api);
    await user.type(
      screen.getByRole('textbox', { name: 'Server address' }),
      'projects.northwind.test{Enter}',
    );
    await waitFor(() => expect(api.calls).toContainEqual(['activate', 's1']));
    expect(api.calls).toContainEqual(['addServer', { url: 'https://projects.northwind.test' }]);
  });

  it('ignores Esc on first launch, where there is nothing to go back to', async () => {
    const api = createFakeApp();
    const { user } = renderApp('/', api);
    await user.keyboard('{Escape}');
    expect(api.calls.some(([name]) => name === 'activate')).toBe(false);
  });
});

describe('add a server', () => {
  it('uses the same form, and Esc goes back to the active server', async () => {
    const api = createFakeApp({ servers: [{ ...NORTHWIND }, { ...LOCAL }] });
    const { user } = renderApp('/servers/add', api);
    expect(screen.getByRole('heading', { name: 'Add a server' })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: /Cancel/ })).toBeInTheDocument();
    await user.type(screen.getByRole('textbox', { name: 'Server address' }), 'x');
    await user.keyboard('{Escape}');
    expect(api.calls).toContainEqual(['activate', 'northwind']);
  });

  it('goes back with Cancel', async () => {
    const api = createFakeApp({ servers: [{ ...NORTHWIND }] });
    const { user } = renderApp('/servers/add', api);
    await user.click(await screen.findByRole('button', { name: /Cancel/ }));
    expect(api.calls).toContainEqual(['activate', 'northwind']);
  });
});
