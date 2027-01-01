// The newest release of Zamu, read from GitHub once while the site builds: its version for the badge beside the
// quick start, and the address of each desktop installer. A build never fails on this. Without an answer the page
// shows no version and every download button opens the releases page, where the reader picks the file.

import { RELEASES_URL } from './links';

const API_URL = 'https://api.github.com/repos/reddevsdotio/zamu/releases/latest';

/** GitHub sends this address on to the page of the newest release. */
export const LATEST_RELEASE_URL = `${RELEASES_URL}/latest`;

/** The installers the page links to, by the names the desktop build gives them. */
const INSTALLERS = {
  macArm: /^Zamu-.+-arm64\.dmg$/,
  macIntel: /^Zamu-.+-x64\.dmg$/,
  windows: /^Zamu-Setup-.+\.exe$/,
  appImage: /^Zamu-.+-x86_64\.AppImage$/,
  deb: /^zamu-desktop_.+_amd64\.deb$/,
};

export type Installer = keyof typeof INSTALLERS;

export interface Release {
  /** Such as "0.18.0", with the address of that release's page. Null when GitHub gave no answer. */
  version: string | null;
  url: string;
  /** The address of each installer, or the releases page for one the release does not have. */
  installers: Record<Installer, string>;
}

/** The part of GitHub's answer that the page uses. */
interface GitHubRelease {
  tag_name: string;
  html_url: string;
  assets: { name: string; browser_download_url: string }[];
}

function isGitHubRelease(body: unknown): body is GitHubRelease {
  const release = body as GitHubRelease | null;
  return (
    typeof release?.tag_name === 'string' &&
    typeof release.html_url === 'string' &&
    Array.isArray(release.assets)
  );
}

function installers(assets: GitHubRelease['assets']): Release['installers'] {
  const address = (name: RegExp) =>
    assets.find((asset) => name.test(asset.name))?.browser_download_url ?? LATEST_RELEASE_URL;
  return {
    macArm: address(INSTALLERS.macArm),
    macIntel: address(INSTALLERS.macIntel),
    windows: address(INSTALLERS.windows),
    appImage: address(INSTALLERS.appImage),
    deb: address(INSTALLERS.deb),
  };
}

interface Options {
  /** GITHUB_TOKEN raises GitHub's limit on requests. SITE_RELEASE_OFFLINE=1 skips the request. */
  env?: Record<string, string | undefined>;
  fetch?: typeof globalThis.fetch;
}

export async function newestRelease({
  env = process.env,
  fetch = globalThis.fetch,
}: Options = {}): Promise<Release> {
  const unknown: Release = { version: null, url: LATEST_RELEASE_URL, installers: installers([]) };
  if (env.SITE_RELEASE_OFFLINE === '1') return unknown;

  try {
    const response = await fetch(API_URL, {
      headers: {
        accept: 'application/vnd.github+json',
        ...(env.GITHUB_TOKEN ? { authorization: `Bearer ${env.GITHUB_TOKEN}` } : {}),
      },
      signal: AbortSignal.timeout(10_000),
    });
    if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
    const body: unknown = await response.json();
    if (!isGitHubRelease(body)) throw new Error('GitHub sent an answer without a release');
    return { version: body.tag_name, url: body.html_url, installers: installers(body.assets) };
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    console.warn(
      `[release] No version on the landing page, and its downloads open the releases page: ${reason}`,
    );
    return unknown;
  }
}
