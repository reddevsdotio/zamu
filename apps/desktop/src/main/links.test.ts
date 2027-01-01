import { describe, expect, it, vi } from 'vitest';
import type { CheckServerResult } from '../shared/app-api';
import { findLinkInArgv, type LinkDeps, LinkRouter, resolveLink } from './links';
import type { SavedServer } from './servers';

const saved = (id: string, url: string): SavedServer => ({
  id,
  name: new URL(url).host,
  url,
  addedAt: '2026-11-01T00:00:00.000Z',
  workspace: null,
  extra: {},
});
const northwind = saved('n', 'https://projects.northwind.test');
const local = saved('l', 'http://localhost:3000');
const find = (origin: string) => [northwind, local].find((server) => server.url === origin);

describe('findLinkInArgv', () => {
  it('finds the zamu:// argument among the others', () => {
    expect(findLinkInArgv(['/opt/Zamu/zamu', '--hidden', 'zamu://projects.northwind.test/w/acme'])).toBe(
      'zamu://projects.northwind.test/w/acme',
    );
    expect(findLinkInArgv(['/opt/Zamu/zamu', 'ZAMU://x.test/'])).toBe('ZAMU://x.test/');
    expect(findLinkInArgv(['/opt/Zamu/zamu', '--hidden'])).toBeNull();
    expect(findLinkInArgv([`zamu://x.test/${'a'.repeat(3000)}`])).toBeNull();
  });
});

describe('resolveLink', () => {
  it('opens a saved https server at the path, query and fragment', () => {
    expect(
      resolveLink('zamu://projects.northwind.test/w/acme/p/PAY/PAY-142?n=nt_1&comment=c_2', find),
    ).toEqual({
      kind: 'saved',
      server: northwind,
      path: '/w/acme/p/PAY/PAY-142?n=nt_1&comment=c_2',
    });
  });

  it('maps localhost to the saved http server with its port', () => {
    expect(resolveLink('zamu://localhost:3000/w/acme/inbox', find)).toEqual({
      kind: 'saved',
      server: local,
      path: '/w/acme/inbox',
    });
  });

  it('describes an unsaved server for the prompt', () => {
    expect(resolveLink('zamu://zamu.side-projects.test/w/side/p/SP/SP-12', find)).toEqual({
      kind: 'unsaved',
      link: 'zamu://zamu.side-projects.test/w/side/p/SP/SP-12',
      origin: 'https://zamu.side-projects.test',
      host: 'zamu.side-projects.test',
      path: '/w/side/p/SP/SP-12',
      webUrl: 'https://zamu.side-projects.test/w/side/p/SP/SP-12',
    });
    expect(resolveLink('zamu://localhost:4000/', find)).toMatchObject({
      kind: 'unsaved',
      origin: 'http://localhost:4000',
    });
  });

  it('ignores what is not a zamu:// link with a host', () => {
    expect(resolveLink('https://projects.northwind.test/w/acme', find)).toBeNull();
    expect(resolveLink('zamu:///w/acme', find)).toBeNull();
    expect(resolveLink('zamu://', find)).toBeNull();
    expect(resolveLink('nonsense', find)).toBeNull();
  });

  it('drops credentials from a link', () => {
    expect(resolveLink('zamu://user:pw@projects.northwind.test/w/acme', find)).toEqual({
      kind: 'saved',
      server: northwind,
      path: '/w/acme',
    });
  });
});

describe('LinkRouter', () => {
  const setup = (
    check: CheckServerResult = { ok: true, url: 'https://zamu.side-projects.test', version: '0.14.0' },
  ) => {
    const added = saved('s', 'https://zamu.side-projects.test');
    const deps = {
      findByOrigin: find,
      openOnServer: vi.fn(),
      showPrompt: vi.fn(),
      back: vi.fn(),
      checkServer: vi.fn(async () => check),
      addServer: vi.fn(() => added),
      openExternal: vi.fn(),
    } satisfies LinkDeps;
    return { deps, router: new LinkRouter(deps), added };
  };

  it('holds links until the app is ready', () => {
    const { deps, router } = setup();
    router.handle('zamu://projects.northwind.test/w/acme');
    expect(deps.openOnServer).not.toHaveBeenCalled();
    router.start();
    expect(deps.openOnServer).toHaveBeenCalledWith(northwind, '/w/acme');
  });

  it('asks before opening a link to an unsaved server, then adds and opens it', async () => {
    const { deps, router, added } = setup();
    router.start();
    router.handle('zamu://zamu.side-projects.test/w/side/p/SP/SP-12');
    expect(deps.showPrompt).toHaveBeenCalled();
    expect(deps.openOnServer).not.toHaveBeenCalled();
    expect(router.pendingLink()).toEqual({
      url: 'zamu://zamu.side-projects.test/w/side/p/SP/SP-12',
      host: 'zamu.side-projects.test',
    });
    await expect(router.accept()).resolves.toMatchObject({ ok: true });
    expect(deps.checkServer).toHaveBeenCalledWith('https://zamu.side-projects.test');
    expect(deps.addServer).toHaveBeenCalledWith('https://zamu.side-projects.test');
    expect(deps.openOnServer).toHaveBeenCalledWith(added, '/w/side/p/SP/SP-12');
    expect(router.pendingLink()).toBeNull();
  });

  it('keeps the link when the server fails the check', async () => {
    const { deps, router } = setup({ ok: false, reason: 'too-old' });
    router.start();
    router.handle('zamu://zamu.side-projects.test/w/side');
    await expect(router.accept()).resolves.toEqual({ ok: false, reason: 'too-old' });
    expect(deps.addServer).not.toHaveBeenCalled();
    expect(router.pendingLink()).not.toBeNull();
  });

  it('opens the https address in the browser or drops the link', () => {
    const { deps, router } = setup();
    router.start();
    router.handle('zamu://zamu.side-projects.test/w/side?n=1');
    router.openInBrowser();
    expect(deps.openExternal).toHaveBeenCalledWith('https://zamu.side-projects.test/w/side?n=1');
    expect(router.pendingLink()).toBeNull();
    router.handle('zamu://zamu.side-projects.test/w/side/p/SP/SP-12?n=1');
    router.openInBrowser();
    expect(deps.openExternal).toHaveBeenLastCalledWith(
      'https://zamu.side-projects.test/w/side/p/SP/SP-12?n=1&open=browser',
    );
    router.handle('zamu://zamu.side-projects.test/w/side');
    router.dismiss();
    expect(router.pendingLink()).toBeNull();
    expect(deps.back).toHaveBeenCalledTimes(3);
  });
});
