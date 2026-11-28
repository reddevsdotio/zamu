import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appImageDesktopEntry, appImagePaths, integrateAppImage } from './appimage';

let root: string;
let home: string;
let appDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'zamu-appimage-'));
  home = join(root, 'home');
  appDir = join(root, 'mount');
  const icons = join(appDir, 'usr', 'share', 'icons', 'hicolor', '512x512', 'apps');
  mkdirSync(icons, { recursive: true });
  mkdirSync(join(appDir, 'resources'));
  writeFileSync(join(icons, 'zamu-desktop.png'), 'png');
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

const input = (env: Record<string, string>) => ({
  env,
  homeDir: home,
  resourcesPath: join(appDir, 'resources'),
});

describe('AppImage integration', () => {
  it('uses ~/.local/share, or $XDG_DATA_HOME, and the icon inside the mount', () => {
    const paths = appImagePaths(input({ APPIMAGE: '/a/Zamu.AppImage' }));
    expect(paths.desktopFile).toBe(join(home, '.local/share/applications/io.reddevs.Zamu.desktop'));
    expect(paths.icon).toBe(join(home, '.local/share/icons/hicolor/512x512/apps/zamu-desktop.png'));
    expect(paths.sourceIcon).toBe(join(appDir, 'usr/share/icons/hicolor/512x512/apps/zamu-desktop.png'));
    const xdg = appImagePaths({
      env: { XDG_DATA_HOME: '/data', APPDIR: '/tmp/.mount_Zamu' },
      homeDir: home,
      resourcesPath: '/elsewhere/resources',
    });
    expect(xdg.desktopFile).toBe('/data/applications/io.reddevs.Zamu.desktop');
    expect(xdg.sourceIcon).toBe('/tmp/.mount_Zamu/usr/share/icons/hicolor/512x512/apps/zamu-desktop.png');
  });

  it('starts the AppImage file and handles zamu:// links', () => {
    const entry = appImageDesktopEntry('/home/ana/My Apps/Zamu.AppImage');
    expect(entry.startsWith('[Desktop Entry]\n')).toBe(true);
    expect(entry).toContain('\nExec="/home/ana/My Apps/Zamu.AppImage" %U\n');
    expect(entry).toContain('\nMimeType=x-scheme-handler/zamu;\n');
    expect(entry).toContain('\nIcon=zamu-desktop\n');
    expect(appImageDesktopEntry('/a/Zamu.AppImage')).toContain('\nExec="/a/Zamu.AppImage" %U\n');
  });

  it('writes the entry and icon, then registers the scheme', async () => {
    const run = vi.fn(async () => undefined);
    const env = { APPIMAGE: '/home/ana/Zamu.AppImage', APPDIR: appDir, LD_LIBRARY_PATH: `${appDir}/usr/lib` };
    expect(await integrateAppImage(input(env), run)).toBe(true);
    const paths = appImagePaths(input(env));
    expect(readFileSync(paths.desktopFile, 'utf8')).toBe(appImageDesktopEntry('/home/ana/Zamu.AppImage'));
    expect(readFileSync(paths.icon, 'utf8')).toBe('png');
    expect(run.mock.calls).toEqual([
      [
        'xdg-mime',
        ['default', 'io.reddevs.Zamu.desktop', 'x-scheme-handler/zamu'],
        { APPIMAGE: env.APPIMAGE, APPDIR: appDir },
      ],
      ['update-desktop-database', [paths.applicationsDir], { APPIMAGE: env.APPIMAGE, APPDIR: appDir }],
    ]);
  });

  it('rewrites the entry only when the AppImage moved', async () => {
    const run = vi.fn(async () => undefined);
    expect(await integrateAppImage(input({ APPIMAGE: '/a/Zamu.AppImage' }), run)).toBe(true);
    expect(await integrateAppImage(input({ APPIMAGE: '/a/Zamu.AppImage' }), run)).toBe(false);
    expect(run).toHaveBeenCalledTimes(2);
    expect(await integrateAppImage(input({ APPIMAGE: '/b/Zamu-0.15.0.AppImage' }), run)).toBe(true);
    expect(run).toHaveBeenCalledTimes(4);
    const { desktopFile } = appImagePaths(input({}));
    expect(readFileSync(desktopFile, 'utf8')).toContain('Exec="/b/Zamu-0.15.0.AppImage" %U');
  });

  it('leaves the .deb and Flatpak alone', async () => {
    const run = vi.fn(async () => undefined);
    expect(await integrateAppImage(input({}), run)).toBe(false);
    expect(
      await integrateAppImage(input({ FLATPAK_ID: 'io.reddevs.Zamu', APPIMAGE: '/a/Zamu.AppImage' }), run),
    ).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(() => readFileSync(appImagePaths(input({})).desktopFile)).toThrow();
  });

  it('still writes the entry when the icon is missing, and never throws', async () => {
    rmSync(join(appDir, 'usr'), { recursive: true });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const run = vi.fn(async () => undefined);
    expect(await integrateAppImage(input({ APPIMAGE: '/a/Zamu.AppImage' }), run)).toBe(true);
    expect(readFileSync(appImagePaths(input({})).desktopFile, 'utf8')).toContain('Exec="/a/Zamu.AppImage"');
    error.mockRestore();
  });

  it('logs a folder it cannot write to and carries on', async () => {
    mkdirSync(join(home, '.local', 'share'), { recursive: true });
    writeFileSync(join(home, '.local', 'share', 'applications'), 'not a folder');
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const run = vi.fn(async () => undefined);
    expect(await integrateAppImage(input({ APPIMAGE: '/a/Zamu.AppImage' }), run)).toBe(false);
    expect(run).not.toHaveBeenCalled();
    expect(error).toHaveBeenCalledWith('AppImage integration failed:', expect.any(String));
    error.mockRestore();
  });
});
