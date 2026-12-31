import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DESKTOP_APP_ID, DesktopMarkerFile } from '@zamu/contracts/cli';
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

  it("writes to the sandbox's own folder inside Flatpak, where the CLI looks", () => {
    const sandbox = `/home/ana/.var/app/${DESKTOP_APP_ID}/.local/state`;
    expect(
      markerPath({ env: { FLATPAK_ID: DESKTOP_APP_ID, XDG_STATE_HOME: sandbox }, homeDir: '/home/ana' }),
    ).toBe('/home/ana/.var/app/io.reddevs.Zamu/.local/state/zamu/desktop.json');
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
