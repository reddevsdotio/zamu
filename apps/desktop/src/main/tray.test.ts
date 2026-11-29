import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it, vi } from 'vitest';

vi.mock('electron', () => ({
  Menu: { buildFromTemplate: vi.fn() },
  Tray: class {},
  nativeImage: { createFromBuffer: vi.fn(() => ({ kind: 'dot' })), createFromPath: vi.fn() },
}));

const { applyBadge, headerText, trayIconDir, trayIconFile, trayItemText, trayMenuTemplate } = await import(
  './tray'
);
type TrayMenuState = import('./tray').TrayMenuState;

const at = (h: number, m: number) => new Date(2026, 10, 28, h, m).toISOString();
const latest = [
  {
    id: 'n1',
    kind: 'mention',
    createdAt: at(9, 41),
    task: { key: 'PAY-142', projectKey: 'PAY', title: 'Retry failed payouts' },
    actor: { name: 'Tomás Ferrer' },
  },
  {
    id: 'n2',
    kind: 'assigned',
    createdAt: at(8, 3),
    task: { key: 'PAY-151', projectKey: 'PAY', title: 'Payout report in CSV' },
    actor: { name: 'Tomás Ferrer' },
  },
];

const state = (over: Partial<TrayMenuState> = {}): TrayMenuState => ({
  platform: 'mac',
  serverName: 'Northwind',
  servers: [
    { id: 's1', name: 'Northwind', url: 'https://projects.northwind.test', active: true, shortcut: 1 },
    { id: 's2', name: 'Local', url: 'http://localhost:3000', active: false, shortcut: 2 },
  ],
  status: 'ok',
  unread: 3,
  latest,
  hasWorkspace: true,
  notificationsOn: true,
  pausedUntil: null,
  now: new Date(2026, 10, 28, 9, 42).getTime(),
  ...over,
});

const actions = () => ({
  openItem: vi.fn(),
  openInbox: vi.fn(),
  openZamu: vi.fn(),
  switchServer: vi.fn(),
  addServer: vi.fn(),
  pause: vi.fn(),
  resume: vi.fn(),
  openSettings: vi.fn(),
  quit: vi.fn(),
});

describe('tray menu', () => {
  it('follows frame 083 on macOS', () => {
    const a = actions();
    const items = trayMenuTemplate(state(), a);
    expect(items.map((item) => item.label ?? item.type)).toEqual([
      'Northwind · 3 unread',
      'Tomás Ferrer mentioned you · PAY-142',
      'Tomás Ferrer assigned you PAY-151',
      'Open Inbox',
      'separator',
      'Open Zamu',
      'Server: Northwind',
      'Pause notifications for 1 hour',
      'Settings…',
      'separator',
      'Quit Zamu',
    ]);
    expect(items[0]?.enabled).toBe(false);
    expect(items[1]?.sublabel).toBe('PAY-142 Retry failed payouts · 9:41');
    items[1]?.click?.(undefined as never, undefined, undefined as never);
    expect(a.openItem).toHaveBeenCalledWith(latest[0]);
    const server = items.find((item) => item.label === 'Server: Northwind');
    expect(
      ((server?.submenu ?? []) as { label?: string; checked?: boolean }[]).map((i) => [i.label, i.checked]),
    ).toEqual([
      ['Northwind', true],
      ['Local', false],
      [undefined, undefined],
      ['Add server…', undefined],
    ]);
    expect(items.find((item) => item.label === 'Quit Zamu')?.accelerator).toBe('Command+Q');
  });

  it('uses one line and Ctrl on Windows and Linux', () => {
    const items = trayMenuTemplate(state({ platform: 'win' }), actions());
    expect(items[1]?.label).toBe('Tomás Ferrer mentioned you · PAY-142 · 9:41');
    expect(items[1]?.sublabel).toBeUndefined();
    expect(items.find((item) => item.label === 'Settings…')?.accelerator).toBe('Ctrl+,');
  });

  it('offers to resume while paused, and no pause while switched off', () => {
    const a = actions();
    const paused = trayMenuTemplate(state({ pausedUntil: new Date(2026, 10, 28, 10, 42).getTime() }), a);
    const resume = paused.find((item) => item.label === 'Resume notifications');
    expect(resume?.sublabel).toBe('Paused until 10:42');
    resume?.click?.(undefined as never, undefined, undefined as never);
    expect(a.resume).toHaveBeenCalled();
    const off = trayMenuTemplate(state({ notificationsOn: false }), a);
    expect(off.find((item) => item.label === 'Pause notifications for 1 hour')?.enabled).toBe(false);
  });

  it('says what it knows in the header', () => {
    expect(headerText({ serverName: null, status: 'idle', unread: null })).toBe('Zamu');
    expect(headerText({ serverName: 'Northwind', status: 'signed-out', unread: null })).toBe(
      'Northwind · not signed in',
    );
    expect(headerText({ serverName: 'Northwind', status: 'failing', unread: 3 })).toBe(
      "Northwind · can't reach the server",
    );
    expect(headerText({ serverName: 'Northwind', status: 'ok', unread: 0 })).toBe(
      'Northwind · nothing unread',
    );
  });

  it('offers to add a server when there is none', () => {
    const items = trayMenuTemplate(
      state({ serverName: null, servers: [], hasWorkspace: false, latest: [] }),
      actions(),
    );
    expect(items.map((item) => item.label ?? item.type)).toContain('Add server…');
    expect(items.map((item) => item.label)).not.toContain('Open Inbox');
  });

  it('keeps two lines per item on macOS only', () => {
    expect(trayItemText(latest[1] as never, true)).toEqual({
      label: 'Tomás Ferrer assigned you PAY-151',
      sublabel: 'PAY-151 Payout report in CSV · 8:03',
    });
  });
});

describe('icons and badges', () => {
  it('names template icons on macOS and plain ones elsewhere', () => {
    expect(trayIconFile('mac', false)).toBe('trayTemplate.png');
    expect(trayIconFile('mac', true)).toBe('trayUnreadTemplate.png');
    expect(trayIconFile('linux', true)).toBe('tray-unread.png');
  });

  it("reads resources/tray in a package and this OS's build/tray folder in development", () => {
    expect(trayIconDir('linux', true, '/opt/Zamu/resources', '/opt/Zamu/resources/app.asar')).toBe(
      '/opt/Zamu/resources/tray',
    );
    expect(trayIconDir('mac', false, '/electron/resources', '/src/apps/desktop')).toBe(
      '/src/apps/desktop/build/tray/mac',
    );
    expect(trayIconDir('win', false, '/electron/resources', '/src/apps/desktop')).toBe(
      '/src/apps/desktop/build/tray/win',
    );
  });

  it('finds every icon it names in build/tray', () => {
    const appPath = fileURLToPath(new URL('../..', import.meta.url));
    for (const platform of ['mac', 'win', 'linux'] as const) {
      for (const unread of [false, true]) {
        const dir = trayIconDir(platform, false, '/unused', appPath);
        expect(existsSync(`${dir}/${trayIconFile(platform, unread)}`), `${platform} unread=${unread}`).toBe(
          true,
        );
      }
    }
  });

  it('counts on the dock and dots the Windows taskbar', () => {
    const target = { setBadgeCount: vi.fn(), setOverlayIcon: vi.fn() };
    applyBadge({ ...target, platform: 'mac' }, 7);
    applyBadge({ ...target, platform: 'mac' }, null);
    expect(target.setBadgeCount.mock.calls).toEqual([[7], [0]]);
    applyBadge({ ...target, platform: 'win' }, 2);
    applyBadge({ ...target, platform: 'win' }, 0);
    expect(target.setOverlayIcon.mock.calls).toEqual([
      [{ kind: 'dot' }, '2 unread'],
      [null, ''],
    ]);
  });
});
