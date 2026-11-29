import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_SETTINGS, parseSettingsFile, SettingsStore } from './settings';

describe('settings', () => {
  it('defaults to notifications on, keep running on, open at login off, system theme', () => {
    expect(parseSettingsFile(null)).toEqual({
      notifications: true,
      keepRunning: true,
      openAtLogin: false,
      theme: 'system',
    });
  });

  it('keeps good fields when others are broken', () => {
    expect(parseSettingsFile({ notifications: false, keepRunning: 'no', theme: 'neon', extra: 1 })).toEqual({
      ...DEFAULT_SETTINGS,
      notifications: false,
    });
  });

  it('saves changes and tells listeners', () => {
    const dir = mkdtempSync(join(tmpdir(), 'zamu-settings-'));
    try {
      const path = join(dir, 'settings.json');
      writeFileSync(path, JSON.stringify({ theme: 'dark' }));
      const store = new SettingsStore(path);
      expect(store.get().theme).toBe('dark');
      const listener = vi.fn();
      store.onChange(listener);
      expect(store.set({ openAtLogin: true })).toMatchObject({ openAtLogin: true, theme: 'dark' });
      expect(listener).toHaveBeenCalledWith(
        expect.objectContaining({ openAtLogin: true }),
        expect.objectContaining({ openAtLogin: false }),
      );
      expect(JSON.parse(readFileSync(path, 'utf8'))).toMatchObject({ openAtLogin: true, theme: 'dark' });
      expect(new SettingsStore(path).get().openAtLogin).toBe(true);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
