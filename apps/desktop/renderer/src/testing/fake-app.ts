// An in-memory window.zamuApp for the pages' tests and for `pnpm dev:renderer` in a browser. It keeps
// servers, settings, the update state, a pending link and the offline state, records every call, and
// lets a test replace any method (to hold a promise open, or to fail).

import type { DesktopServer } from '@zamu/contracts/desktop';
import type {
  AppSettings,
  CheckServerResult,
  OfflineState,
  PendingLink,
  UpdateStatus,
  ZamuAppApi,
} from '../../../src/shared/app-api';

export interface FakeAppState {
  servers: DesktopServer[];
  settings: AppSettings;
  update: UpdateStatus;
  link: PendingLink | null;
  offline: OfflineState | null;
  /** What checkServer answers per typed address or saved url; others are unreachable. */
  checks: Record<string, CheckServerResult>;
}

export type FakeApp = ZamuAppApi & {
  state: FakeAppState;
  /** Every call as [method, ...args]. */
  calls: unknown[][];
};

export const NORTHWIND: DesktopServer = {
  id: 'northwind',
  name: 'Northwind',
  url: 'https://projects.northwind.test',
  active: true,
  shortcut: 1,
};

export const LOCAL: DesktopServer = {
  id: 'local',
  name: 'Local',
  url: 'http://localhost:3000',
  active: false,
  shortcut: 2,
};

export function createFakeApp(
  init: Partial<FakeAppState> & { platform?: ZamuAppApi['platform'] } = {},
  overrides: Partial<ZamuAppApi> = {},
): FakeApp {
  const state: FakeAppState = {
    servers: init.servers ?? [],
    settings: init.settings ?? {
      notifications: true,
      keepRunning: true,
      openAtLogin: false,
      theme: 'system',
    },
    update: init.update ?? {
      state: 'up-to-date',
      current: '0.14.0',
      checkedAt: '2026-11-28T10:00:00.000Z',
    },
    link: init.link ?? null,
    offline: init.offline ?? null,
    checks: init.checks ?? {},
  };
  const calls: unknown[][] = [];
  const log = (name: string, ...args: unknown[]) => {
    calls.push([name, ...args]);
  };
  const find = (id: string) => {
    const server = state.servers.find((item) => item.id === id);
    if (!server) throw new Error('No such server.');
    return server;
  };
  const renumber = () => {
    state.servers = state.servers.map((server, index) => ({
      ...server,
      shortcut: index < 9 ? index + 1 : null,
    }));
  };

  const api: FakeApp = {
    state,
    calls,
    version: '0.14.0',
    platform: init.platform ?? 'mac',
    async checkServer(address) {
      log('checkServer', address);
      return state.checks[address] ?? { ok: false, reason: 'unreachable' };
    },
    async addServer(input) {
      log('addServer', input);
      const existing = state.servers.find((server) => server.url === input.url);
      if (existing) return existing;
      const server: DesktopServer = {
        id: `s${state.servers.length + 1}`,
        name: input.name ?? new URL(input.url).host,
        url: input.url,
        active: false,
        shortcut: null,
      };
      state.servers = [...state.servers, server];
      renumber();
      return find(server.id);
    },
    async listServers() {
      log('listServers');
      return state.servers.map((server) => ({ ...server }));
    },
    async renameServer(id, name) {
      log('renameServer', id, name);
      find(id);
      state.servers = state.servers.map((server) => (server.id === id ? { ...server, name } : server));
      return find(id);
    },
    async removeServer(id) {
      log('removeServer', id);
      state.servers = state.servers.filter((server) => server.id !== id);
      renumber();
    },
    async activate(id) {
      log('activate', id);
      find(id);
      state.servers = state.servers.map((server) => ({ ...server, active: server.id === id }));
    },
    async getSettings() {
      log('getSettings');
      return { ...state.settings };
    },
    async setSettings(partial) {
      log('setSettings', partial);
      state.settings = { ...state.settings, ...partial };
      return { ...state.settings };
    },
    async updateStatus() {
      log('updateStatus');
      return { ...state.update };
    },
    async checkForUpdates() {
      log('checkForUpdates');
      return { ...state.update };
    },
    restartToUpdate() {
      log('restartToUpdate');
    },
    async pendingLink() {
      log('pendingLink');
      return state.link;
    },
    async acceptLink() {
      log('acceptLink');
      const host = state.link?.host ?? '';
      return state.checks[host] ?? { ok: false, reason: 'unreachable' };
    },
    async openLinkInBrowser() {
      log('openLinkInBrowser');
      state.link = null;
    },
    async dismissLink() {
      log('dismissLink');
      state.link = null;
    },
    async offlineState() {
      log('offlineState');
      return state.offline;
    },
    async retryNow() {
      log('retryNow');
    },
  };
  for (const [name, method] of Object.entries(overrides)) {
    if (typeof method === 'function') {
      (api as unknown as Record<string, unknown>)[name] = (...args: unknown[]) => {
        log(name, ...args);
        return (method as (...a: unknown[]) => unknown)(...args);
      };
    }
  }
  return api;
}

/**
 * Sample data for `pnpm dev:renderer`: ?servers=0 starts empty, ?theme=dark forces a theme, ?os=win
 * draws the Windows chrome, ?update=disabled hides the update button.
 */
export function sampleApp(params: URLSearchParams): FakeApp {
  const now = Date.now();
  const platform = (params.get('os') as ZamuAppApi['platform'] | null) ?? 'mac';
  return createFakeApp({
    platform,
    servers: params.get('servers') === '0' ? [] : [{ ...NORTHWIND }, { ...LOCAL }],
    settings: {
      notifications: true,
      keepRunning: true,
      openAtLogin: false,
      theme: (params.get('theme') as AppSettings['theme'] | null) ?? 'system',
    },
    update:
      params.get('update') === 'disabled'
        ? { state: 'disabled', disabledReason: 'flatpak', current: '0.14.0', checkedAt: null }
        : { state: 'up-to-date', current: '0.14.0', checkedAt: new Date(now - 2 * 3_600_000).toISOString() },
    link: { url: 'zamu://zamu.side-projects.test/w/side/p/SP/SP-12', host: 'zamu.side-projects.test' },
    offline: {
      server: { ...NORTHWIND },
      lastOkAt: new Date(now - 12 * 60_000).toISOString(),
      nextRetryAt: new Date(now + 24_000).toISOString(),
    },
    checks: {
      'projects.northwind.test': { ok: true, url: 'https://projects.northwind.test', version: '0.14.0' },
      'https://projects.northwind.test': {
        ok: true,
        url: 'https://projects.northwind.test',
        version: '0.14.0',
      },
      'http://localhost:3000': { ok: true, url: 'http://localhost:3000', version: '0.15.0-dev' },
      'old.northwind.test': { ok: false, reason: 'too-old', version: '0.11.0' },
      'example.com': { ok: false, reason: 'not-zamu' },
    },
  });
}
