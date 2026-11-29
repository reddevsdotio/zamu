import { describe, expect, it, vi } from 'vitest';
import { appMenuTemplate } from './menu';

const servers = Array.from({ length: 10 }, (_, i) => ({
  id: `s${i}`,
  name: `Server ${i + 1}`,
  url: `https://s${i}.test`,
  active: i === 0,
  shortcut: i < 9 ? i + 1 : null,
}));
const actions = () => ({
  switchServer: vi.fn(),
  addServer: vi.fn(),
  openSettings: vi.fn(),
  openInbox: vi.fn(),
  closeWindow: vi.fn(),
  quit: vi.fn(),
});

type Item = { label?: string; accelerator?: string; role?: string; submenu?: Item[]; click?: () => void };
const flat = (items: Item[]): Item[] => items.flatMap((item) => [item, ...flat(item.submenu ?? [])]);

describe('app menu', () => {
  it('switches servers with ⌘1 to ⌘9 and leaves the tenth without a key', () => {
    const a = actions();
    const items = flat(appMenuTemplate({ platform: 'mac', servers }, a) as Item[]);
    const serverItems = items.filter((item) => item.label?.startsWith('Server '));
    expect(serverItems.map((item) => item.accelerator)).toEqual([
      'CmdOrCtrl+1',
      'CmdOrCtrl+2',
      'CmdOrCtrl+3',
      'CmdOrCtrl+4',
      'CmdOrCtrl+5',
      'CmdOrCtrl+6',
      'CmdOrCtrl+7',
      'CmdOrCtrl+8',
      'CmdOrCtrl+9',
      undefined,
    ]);
    serverItems[2]?.click?.();
    expect(a.switchServer).toHaveBeenCalledWith('s2');
  });

  it('binds settings, close and quit on every OS', () => {
    for (const platform of ['mac', 'win', 'linux'] as const) {
      const a = actions();
      const items = flat(appMenuTemplate({ platform, servers: [] }, a) as Item[]);
      const by = (key: string) => items.find((item) => item.accelerator === key);
      by('CmdOrCtrl+,')?.click?.();
      by('CmdOrCtrl+W')?.click?.();
      by('CmdOrCtrl+Q')?.click?.();
      expect(a.openSettings).toHaveBeenCalled();
      expect(a.closeWindow).toHaveBeenCalled();
      expect(a.quit).toHaveBeenCalled();
      expect(items.some((item) => item.role === 'paste')).toBe(true);
    }
  });
});
