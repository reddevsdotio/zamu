import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { LATEST_RELEASE_URL, newestRelease } from './release';

const page = 'https://github.com/reddevsdotio/zamu/releases/tag/0.18.0';
const download = (name: string) => `https://github.com/reddevsdotio/zamu/releases/download/0.18.0/${name}`;

// What release 0.18.0 carries, in GitHub's order.
const names = [
  'compose.yaml',
  'latest-linux.yml',
  'latest-mac.yml',
  'latest.yml',
  'Zamu-0.18.0-arm64.dmg',
  'Zamu-0.18.0-arm64.dmg.blockmap',
  'Zamu-0.18.0-arm64.zip',
  'Zamu-0.18.0-arm64.zip.blockmap',
  'Zamu-0.18.0-x64.dmg',
  'Zamu-0.18.0-x64.dmg.blockmap',
  'Zamu-0.18.0-x64.zip',
  'Zamu-0.18.0-x64.zip.blockmap',
  'Zamu-0.18.0-x86_64.AppImage',
  'Zamu-0.18.0-x86_64.flatpak',
  'zamu-desktop_0.18.0_amd64.deb',
  'Zamu-Setup-0.18.0.exe',
  'Zamu-Setup-0.18.0.exe.blockmap',
];

const answer = (assets: string[]) =>
  vi.fn<typeof fetch>(async () =>
    Response.json({
      tag_name: '0.18.0',
      html_url: page,
      assets: assets.map((name) => ({ name, browser_download_url: download(name) })),
    }),
  );

const nothingKnown = {
  version: null,
  url: LATEST_RELEASE_URL,
  installers: {
    macArm: LATEST_RELEASE_URL,
    macIntel: LATEST_RELEASE_URL,
    windows: LATEST_RELEASE_URL,
    appImage: LATEST_RELEASE_URL,
    deb: LATEST_RELEASE_URL,
  },
};

describe('newestRelease', () => {
  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('reads the version and the address of each installer', async () => {
    const fetch = answer(names);

    expect(await newestRelease({ env: {}, fetch })).toEqual({
      version: '0.18.0',
      url: page,
      installers: {
        macArm: download('Zamu-0.18.0-arm64.dmg'),
        macIntel: download('Zamu-0.18.0-x64.dmg'),
        windows: download('Zamu-Setup-0.18.0.exe'),
        appImage: download('Zamu-0.18.0-x86_64.AppImage'),
        deb: download('zamu-desktop_0.18.0_amd64.deb'),
      },
    });
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('sends the token only when there is one', async () => {
    const fetch = answer(names);
    await newestRelease({ env: {}, fetch });
    await newestRelease({ env: { GITHUB_TOKEN: 'abc' }, fetch });

    const authorization = fetch.mock.calls.map(([, init]) => new Headers(init?.headers).get('authorization'));
    expect(authorization).toEqual([null, 'Bearer abc']);
  });

  it('sends the reader to the releases page for an installer the release lacks, and only for that one', async () => {
    const release = await newestRelease({
      env: {},
      fetch: answer(names.filter((name) => name !== 'Zamu-0.18.0-x64.dmg')),
    });

    expect(release.version).toBe('0.18.0');
    expect(release.installers.macIntel).toBe(LATEST_RELEASE_URL);
    expect(release.installers.macArm).toBe(download('Zamu-0.18.0-arm64.dmg'));
    expect(release.installers.windows).toBe(download('Zamu-Setup-0.18.0.exe'));
  });

  it.each([
    ['the request fails', async () => Promise.reject(new Error('offline'))],
    ['GitHub refuses', async () => Response.json({ message: 'rate limit' }, { status: 403 })],
    ['the answer is not JSON', async () => new Response('<html>')],
    ['the answer holds no release', async () => Response.json({ message: 'hello' })],
  ])('goes on without a version when %s, and says so', async (_case, fetch) => {
    expect(await newestRelease({ env: {}, fetch })).toEqual(nothingKnown);
    expect(console.warn).toHaveBeenCalledOnce();
  });

  it('asks nobody when SITE_RELEASE_OFFLINE is 1', async () => {
    const fetch = answer(names);

    expect(await newestRelease({ env: { SITE_RELEASE_OFFLINE: '1' }, fetch })).toEqual(nothingKnown);
    expect(fetch).not.toHaveBeenCalled();
  });
});
