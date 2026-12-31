import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  autostartEntry,
  autostartPath,
  launchCommand,
  launchedAtLogin,
  linuxPackaging,
  quoteExecArg,
  setLinuxAutostart,
} from './login-items';

const flatpakEnv = { FLATPAK_ID: 'io.reddevs.Zamu' };

describe('open at login on Linux', () => {
  it('writes to the autostart folder', () => {
    expect(autostartPath({ env: {}, homeDir: '/home/ana' })).toBe(
      '/home/ana/.config/autostart/io.reddevs.Zamu.desktop',
    );
    expect(autostartPath({ env: { XDG_CONFIG_HOME: '/cfg' }, homeDir: '/home/ana' })).toBe(
      '/cfg/autostart/io.reddevs.Zamu.desktop',
    );
  });

  it('starts the AppImage or the binary, hidden', () => {
    expect(
      launchCommand({ env: { APPIMAGE: '/home/ana/Apps/Zamu.AppImage' }, execPath: '/tmp/.mount/zamu' }),
    ).toEqual(['/home/ana/Apps/Zamu.AppImage']);
    const entry = autostartEntry({ env: {}, execPath: '/opt/Zamu/zamu' });
    expect(entry).toContain('Exec=/opt/Zamu/zamu --hidden\n');
    expect(entry.startsWith('[Desktop Entry]\n')).toBe(true);
  });

  it('quotes paths with spaces and shell characters', () => {
    expect(quoteExecArg('/home/ana/My Apps/Zamu.AppImage')).toBe('"/home/ana/My Apps/Zamu.AppImage"');
    expect(quoteExecArg('/a/$b"c')).toBe('"/a/\\$b\\"c"');
    expect(quoteExecArg('/opt/Zamu/zamu', true)).toBe('"/opt/Zamu/zamu"');
    expect(quoteExecArg('/home/ana/100%/Zamu')).toBe('"/home/ana/100%%/Zamu"');
  });

  it('escapes the backslashes of the Exec quoting once more, as the spec asks', () => {
    const entry = autostartEntry({ env: { APPIMAGE: '/home/ana/$Apps/Zamu.AppImage' }, execPath: '/x' });
    expect(entry).toContain('Exec="/home/ana/\\\\$Apps/Zamu.AppImage" --hidden\n');
  });

  it('tells the packages apart', () => {
    expect(linuxPackaging(flatpakEnv)).toBe('flatpak');
    expect(linuxPackaging({ APPIMAGE: '/home/ana/Zamu.AppImage' })).toBe('appimage');
    expect(linuxPackaging({})).toBe('deb');
    expect(autostartEntry({ env: {}, execPath: '/opt/Zamu/zamu-desktop' })).toContain(
      '\nIcon=zamu-desktop\n',
    );
  });

  it('adds and removes the entry', async () => {
    const home = mkdtempSync(join(tmpdir(), 'zamu-autostart-'));
    try {
      const input = { env: {}, homeDir: home, execPath: '/opt/Zamu/zamu-desktop' };
      const path = join(home, '.config', 'autostart', 'io.reddevs.Zamu.desktop');
      await setLinuxAutostart(true, input);
      expect(readFileSync(path, 'utf8')).toBe(autostartEntry(input));
      await setLinuxAutostart(false, input);
      expect(() => readFileSync(path)).toThrow();
    } finally {
      rmSync(home, { recursive: true, force: true });
    }
  });

  it('starts hidden when the OS launched it at login', () => {
    expect(launchedAtLogin(['zamu', '--hidden'], false)).toBe(true);
    expect(launchedAtLogin(['zamu'], true)).toBe(true);
    expect(launchedAtLogin(['zamu'], false)).toBe(false);
  });
});
