// Test support (imported by *.test.ts(x) only): a stand-in for the desktop app's window.zamuDesktop that
// records every call and fires "update downloaded" on demand.
//
//   const desktop = installFakeDesktop({ platform: 'win' });
//   …render…
//   desktop.fireUpdate('0.15.0');
//   expect(desktop.calls).toContainEqual(['switchServer', 'local']);
//   desktop.uninstall();   // or uninstallFakeDesktop() in afterEach

import type { DesktopPlatform, DesktopServer, ZamuDesktopBridge } from '@zamu/contracts';

export const NORTHWIND_SERVER: DesktopServer = {
  id: 'northwind',
  name: 'Northwind',
  url: 'https://projects.northwind.test',
  active: true,
  shortcut: 1,
};

export const LOCAL_SERVER: DesktopServer = {
  id: 'local',
  name: 'Local',
  url: 'http://localhost:3000',
  active: false,
  shortcut: 2,
};

export type FakeDesktopCall = [name: keyof ZamuDesktopBridge, ...args: unknown[]];

export interface FakeDesktop {
  bridge: ZamuDesktopBridge;
  calls: FakeDesktopCall[];
  /** The servers bridge.servers() answers with. */
  servers: DesktopServer[];
  /** Calls every onUpdateReady listener, as the app does once an update has downloaded. */
  fireUpdate: (version: string) => void;
  /** Listeners still subscribed to onUpdateReady. */
  listenerCount: () => number;
  uninstall: () => void;
}

export function createFakeDesktop(
  options: { platform?: DesktopPlatform; servers?: DesktopServer[] } = {},
): FakeDesktop {
  const calls: FakeDesktopCall[] = [];
  const listeners = new Set<(version: string) => void>();
  const fake: FakeDesktop = {
    calls,
    servers: options.servers ?? [NORTHWIND_SERVER, LOCAL_SERVER],
    bridge: {
      version: '0.14.0',
      platform: options.platform ?? 'mac',
      servers: async () => {
        calls.push(['servers']);
        return fake.servers;
      },
      switchServer: (id) => void calls.push(['switchServer', id]),
      addServer: () => void calls.push(['addServer']),
      openSettings: () => void calls.push(['openSettings']),
      workspaceChanged: (slug) => void calls.push(['workspaceChanged', slug]),
      onUpdateReady: (cb) => {
        listeners.add(cb);
        return () => void listeners.delete(cb);
      },
      restartToUpdate: () => void calls.push(['restartToUpdate']),
    },
    fireUpdate: (version) => {
      for (const listener of listeners) listener(version);
    },
    listenerCount: () => listeners.size,
    uninstall: uninstallFakeDesktop,
  };
  return fake;
}

/** A fake bridge set as window.zamuDesktop, as the app's preload does before the page loads. */
export function installFakeDesktop(options?: Parameters<typeof createFakeDesktop>[0]): FakeDesktop {
  const fake = createFakeDesktop(options);
  window.zamuDesktop = fake.bridge;
  return fake;
}

/** Back to a browser: no window.zamuDesktop. */
export function uninstallFakeDesktop(): void {
  delete window.zamuDesktop;
}
