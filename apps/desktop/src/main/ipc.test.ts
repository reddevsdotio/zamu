import { describe, expect, it, vi } from 'vitest';
import { APP_CHANNELS, DESKTOP_CHANNELS } from '../shared/channels';

vi.mock('electron', () => ({
  BaseWindow: class {},
  WebContentsView: class {},
  nativeTheme: { on: vi.fn(), shouldUseDarkColors: false },
  shell: { openExternal: vi.fn() },
  clipboard: { writeText: vi.fn() },
  Menu: { buildFromTemplate: vi.fn() },
}));

const { IPC_ARGS, isTrustedAppSender, parseIpcArgs, registerIpc, trustedServerSender } = await import(
  './ipc'
);
type Handlers = import('./ipc').IpcHandlers;
type SenderInfo = import('./ipc').SenderInfo;

const checks = {
  isAppView: (id: number) => id === 1,
  serverOfView: (id: number) => (id === 2 ? { id: 's1', origin: 'https://projects.northwind.test' } : null),
};
const appSender: SenderInfo = { webContentsId: 1, frameUrl: 'app://zamu/settings', isTopFrame: true };
const serverSender: SenderInfo = {
  webContentsId: 2,
  frameUrl: 'https://projects.northwind.test/w/acme',
  isTopFrame: true,
};

describe('parseIpcArgs', () => {
  it('accepts arguments that fit', () => {
    expect(parseIpcArgs(APP_CHANNELS.checkServer, ['projects.northwind.test'])).toEqual([
      'projects.northwind.test',
    ]);
    expect(parseIpcArgs(APP_CHANNELS.addServer, [{ url: 'localhost:3000', name: 'Local' }])).toEqual([
      { url: 'localhost:3000', name: 'Local' },
    ]);
    expect(parseIpcArgs(APP_CHANNELS.renameServer, ['id-1', '  Northwind  '])).toEqual(['id-1', 'Northwind']);
    expect(parseIpcArgs(APP_CHANNELS.setSettings, [{ theme: 'dark', notifications: false }])).toEqual([
      { theme: 'dark', notifications: false },
    ]);
    expect(parseIpcArgs(DESKTOP_CHANNELS.workspaceChanged, ['acme'])).toEqual(['acme']);
    expect(parseIpcArgs(APP_CHANNELS.listServers, [])).toEqual([]);
  });

  it('refuses everything else', () => {
    expect(parseIpcArgs(APP_CHANNELS.checkServer, [42])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.checkServer, ['x'.repeat(3000)])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.checkServer, [])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.addServer, [{ url: 'a.test', admin: true }])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.renameServer, ['id-1', ''])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.renameServer, ['../../etc', 'Name'])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.setSettings, [{ theme: 'neon' }])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.setSettings, [{ keepRunning: 'yes' }])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.setSettings, [{ __proto__: { x: 1 }, extra: 1 }])).toBeNull();
    expect(parseIpcArgs(DESKTOP_CHANNELS.workspaceChanged, ['Not A Slug'])).toBeNull();
    expect(parseIpcArgs(DESKTOP_CHANNELS.switchServer, [{ id: 'x' }])).toBeNull();
    expect(parseIpcArgs(APP_CHANNELS.listServers, ['extra'])).toBeNull();
  });

  it('has a schema for every channel', () => {
    for (const channel of [...Object.values(APP_CHANNELS), ...Object.values(DESKTOP_CHANNELS)]) {
      if (channel === DESKTOP_CHANNELS.updateReady) continue;
      expect(IPC_ARGS).toHaveProperty([channel]);
    }
  });
});

describe('sender checks', () => {
  it('trusts only the app view showing app://zamu in its top frame', () => {
    expect(isTrustedAppSender(appSender, checks)).toBe(true);
    expect(isTrustedAppSender({ ...appSender, isTopFrame: false }, checks)).toBe(false);
    expect(isTrustedAppSender({ ...appSender, frameUrl: 'https://evil.test/' }, checks)).toBe(false);
    expect(isTrustedAppSender({ ...appSender, webContentsId: 2 }, checks)).toBe(false);
    expect(isTrustedAppSender({ ...appSender, frameUrl: null }, checks)).toBe(false);
  });

  it("trusts a server view only on that server's origin", () => {
    expect(trustedServerSender(serverSender, checks)).toBe('s1');
    expect(
      trustedServerSender({ ...serverSender, frameUrl: 'https://auth.northwind.test/login' }, checks),
    ).toBeNull();
    expect(trustedServerSender({ ...serverSender, isTopFrame: false }, checks)).toBeNull();
    expect(trustedServerSender({ ...serverSender, webContentsId: 1 }, checks)).toBeNull();
  });
});

describe('registerIpc', () => {
  const setup = () => {
    const handles = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const ons = new Map<string, (event: unknown, ...args: unknown[]) => void>();
    const ipcMain = {
      handle: (channel: string, fn: (event: unknown, ...args: unknown[]) => unknown) =>
        handles.set(channel, fn),
      on: (channel: string, fn: (event: unknown, ...args: unknown[]) => void) => ons.set(channel, fn),
    };
    const handlers = {
      checkServer: vi.fn(async () => ({ ok: true as const, url: 'https://a.test', version: '0.14.0' })),
      renameServer: vi.fn(),
      workspaceChanged: vi.fn(),
      switchServer: vi.fn(),
      listServers: vi.fn(() => []),
    } as unknown as Handlers;
    registerIpc(ipcMain as never, checks, handlers, (event) => event as unknown as SenderInfo);
    return { handles, ons, handlers };
  };

  it('runs a valid call from the right sender', async () => {
    const { handles, handlers } = setup();
    await expect(handles.get(APP_CHANNELS.checkServer)?.(appSender, 'a.test')).resolves.toMatchObject({
      ok: true,
    });
    expect(handlers.checkServer).toHaveBeenCalledWith('a.test');
  });

  it('rejects a call from a server page or with bad arguments', () => {
    const { handles, handlers } = setup();
    expect(() => handles.get(APP_CHANNELS.checkServer)?.(serverSender, 'a.test')).toThrow('Refused.');
    expect(() => handles.get(APP_CHANNELS.renameServer)?.(appSender, 'id', 42)).toThrow(/Invalid arguments/);
    expect(handlers.checkServer).not.toHaveBeenCalled();
    expect(handlers.renameServer).not.toHaveBeenCalled();
  });

  it('passes the sending server to workspaceChanged and drops anything else', () => {
    const { ons, handlers } = setup();
    ons.get(DESKTOP_CHANNELS.workspaceChanged)?.(serverSender, 'acme');
    expect(handlers.workspaceChanged).toHaveBeenCalledWith('s1', 'acme');
    ons.get(DESKTOP_CHANNELS.workspaceChanged)?.(appSender, 'acme');
    ons.get(DESKTOP_CHANNELS.workspaceChanged)?.(serverSender, 'ACME!');
    ons.get(DESKTOP_CHANNELS.switchServer)?.({ ...serverSender, frameUrl: 'https://evil.test/' }, 's2');
    expect(handlers.workspaceChanged).toHaveBeenCalledTimes(1);
    expect(handlers.switchServer).not.toHaveBeenCalled();
  });
});
