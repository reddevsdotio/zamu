import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DesktopMarkerFile } from '@zamu/contracts/cli';
import { describe, expect, it } from 'vitest';
import { markerContents, markerPath, writeMarker } from './marker';

describe('marker', () => {
  it('uses $XDG_STATE_HOME/zamu/desktop.json, else ~/.local/state, as the CLI does', () => {
    expect(markerPath({ env: { XDG_STATE_HOME: '/var/state' }, homeDir: '/home/ana' })).toBe(
      '/var/state/zamu/desktop.json',
    );
    expect(markerPath({ env: {}, homeDir: '/home/ana' })).toBe('/home/ana/.local/state/zamu/desktop.json');
    expect(markerPath({ env: { XDG_STATE_HOME: 'relative' }, homeDir: '/home/ana' })).toBe(
      '/home/ana/.local/state/zamu/desktop.json',
    );
  });

  it("writes to the host's folder from inside Flatpak", () => {
    expect(
      markerPath({
        env: {
          FLATPAK_ID: 'io.reddevs.Zamu',
          XDG_STATE_HOME: '/home/ana/.var/app/io.reddevs.Zamu/.local/state',
          HOST_XDG_STATE_HOME: '/home/ana/.local/state',
        },
        homeDir: '/home/ana',
      }),
    ).toBe('/home/ana/.local/state/zamu/desktop.json');
    expect(
      markerPath({
        env: { FLATPAK_ID: 'io.reddevs.Zamu', XDG_STATE_HOME: '/home/ana/.var/app/x/.local/state' },
        homeDir: '/home/ana',
      }),
    ).toBe('/home/ana/.local/state/zamu/desktop.json');
  });

  it('writes the version and scheme the CLI expects', async () => {
    expect(DesktopMarkerFile.parse(markerContents('0.14.0'))).toEqual({ version: '0.14.0', scheme: 'zamu' });
    const dir = mkdtempSync(join(tmpdir(), 'zamu-marker-'));
    try {
      const path = await writeMarker({
        env: { XDG_STATE_HOME: dir },
        homeDir: '/nonexistent',
        version: '0.14.0',
      });
      expect(path).toBe(join(dir, 'zamu', 'desktop.json'));
      expect(
        DesktopMarkerFile.parse(JSON.parse(readFileSync(join(dir, 'zamu', 'desktop.json'), 'utf8'))),
      ).toEqual({
        version: '0.14.0',
        scheme: 'zamu',
      });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});
