import { EventEmitter } from 'node:events';
import { describe, expect, it, vi } from 'vitest';
import { type AutoUpdaterLike, CHECK_INTERVAL_MS, Updater, updateSupport } from './updates';

describe('updateSupport', () => {
  it('updates macOS, Windows and AppImage builds', () => {
    expect(updateSupport({ platform: 'darwin', env: {}, isPackaged: true })).toEqual({ enabled: true });
    expect(updateSupport({ platform: 'win32', env: {}, isPackaged: true })).toEqual({ enabled: true });
    expect(
      updateSupport({ platform: 'linux', env: { APPIMAGE: '/home/ana/Zamu.AppImage' }, isPackaged: true }),
    ).toEqual({
      enabled: true,
    });
  });

  it('leaves Flatpak and .deb builds to their package manager', () => {
    expect(
      updateSupport({ platform: 'linux', env: { FLATPAK_ID: 'io.reddevs.Zamu' }, isPackaged: true }),
    ).toEqual({
      enabled: false,
      reason: 'flatpak',
    });
    expect(
      updateSupport({
        platform: 'linux',
        env: { FLATPAK_ID: 'io.reddevs.Zamu', APPIMAGE: '/x' },
        isPackaged: true,
      }),
    ).toMatchObject({ reason: 'flatpak' });
    expect(updateSupport({ platform: 'linux', env: {}, isPackaged: true })).toEqual({
      enabled: false,
      reason: 'deb',
    });
  });

  it('never checks from a development build', () => {
    expect(updateSupport({ platform: 'darwin', env: {}, isPackaged: false })).toEqual({
      enabled: false,
      reason: 'development',
    });
  });
});

class FakeUpdater extends EventEmitter implements AutoUpdaterLike {
  autoDownload = false;
  autoInstallOnAppQuit = false;
  next: 'available' | 'none' | 'error' = 'none';
  checkForUpdates = vi.fn(async () => {
    this.emit('checking-for-update');
    if (this.next === 'error') throw new Error('offline');
    if (this.next === 'available') this.emit('update-available', { version: '0.15.0' });
    else this.emit('update-not-available', { version: '0.14.0' });
    return null;
  });
  quitAndInstall = vi.fn();
}

describe('Updater', () => {
  const now = () => new Date('2026-11-28T09:00:00.000Z');

  it('stays off and never loads electron-updater when disabled', async () => {
    const load = vi.fn();
    const updater = new Updater({
      current: '0.14.0',
      support: { enabled: false, reason: 'deb' },
      load,
      onReady: vi.fn(),
    });
    updater.start();
    await expect(updater.check()).resolves.toEqual({
      state: 'disabled',
      current: '0.14.0',
      disabledReason: 'deb',
      checkedAt: null,
    });
    expect(load).not.toHaveBeenCalled();
  });

  it('checks at start and every 6 hours, and reports a download', async () => {
    const fake = new FakeUpdater();
    const every = vi.fn();
    const onReady = vi.fn();
    const updater = new Updater({
      current: '0.14.0',
      support: { enabled: true },
      load: () => fake,
      now,
      setInterval: every,
      onReady,
    });
    updater.start();
    expect(every).toHaveBeenCalledWith(expect.any(Function), CHECK_INTERVAL_MS);
    expect(fake.autoDownload).toBe(true);
    expect(fake.autoInstallOnAppQuit).toBe(true);
    // check() during the start's check returns that same check.
    await expect(updater.check()).resolves.toMatchObject({
      state: 'up-to-date',
      checkedAt: '2026-11-28T09:00:00.000Z',
    });
    expect(fake.checkForUpdates).toHaveBeenCalledTimes(1);

    fake.next = 'available';
    await expect(updater.check()).resolves.toMatchObject({ state: 'downloading', version: '0.15.0' });
    expect(updater.readyVersion()).toBeNull();
    fake.emit('update-downloaded', { version: '0.15.0' });
    expect(onReady).toHaveBeenCalledWith('0.15.0');
    expect(updater.readyVersion()).toBe('0.15.0');
    updater.restart();
    expect(fake.quitAndInstall).toHaveBeenCalledWith(false, true);
  });

  it('reports a failed check as error', async () => {
    const fake = new FakeUpdater();
    fake.next = 'error';
    const updater = new Updater({
      current: '0.14.0',
      support: { enabled: true },
      load: () => fake,
      now,
      onReady: vi.fn(),
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await expect(updater.check()).resolves.toMatchObject({ state: 'error' });
  });
});
