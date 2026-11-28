// M9: zamu:// links for the desktop app. A link mirrors the web address of a page with the scheme
// swapped: zamu://<host>[:port]/w/<slug>/p/<PROJECT>/<KEY>. The web app ("Open in desktop app"),
// the CLI (zamu open) and the desktop app all convert with these two functions, so the three agree.
// A local server (localhost, 127.0.0.1, [::1]) maps back to http, every other host to https.

/** The URL scheme the desktop app registers. */
export const DESKTOP_URL_SCHEME = 'zamu';

const LOCAL_HOSTS = new Set(['localhost', '127.0.0.1', '[::1]']);

/** The web path of a task page: /w/<slug>/p/<PROJECT>/<KEY>. */
export function taskWebPath(workspace: string, projectKey: string, taskKey: string): string {
  return `/w/${encodeURIComponent(workspace)}/p/${encodeURIComponent(projectKey)}/${encodeURIComponent(taskKey)}`;
}

/**
 * The zamu:// link for a web address of a Zamu server, path, query and fragment kept:
 * https://projects.northwind.test/w/acme/p/PAY/PAY-142?n=… becomes
 * zamu://projects.northwind.test/w/acme/p/PAY/PAY-142?n=…. Null for anything but http(s).
 */
export function desktopLinkFromWebUrl(webUrl: string): string | null {
  let url: URL;
  try {
    url = new URL(webUrl);
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  return `${DESKTOP_URL_SCHEME}://${url.host}${url.pathname}${url.search}${url.hash}`;
}

/** The web address a zamu:// link stands for. Null when the link is not zamu:// or has no host. */
export function webUrlFromDesktopLink(link: string): string | null {
  let url: URL;
  try {
    url = new URL(link);
  } catch {
    return null;
  }
  if (url.protocol !== `${DESKTOP_URL_SCHEME}:` || url.host === '') return null;
  const protocol = LOCAL_HOSTS.has(url.hostname.toLowerCase()) ? 'http' : 'https';
  const path = url.pathname === '' ? '/' : url.pathname;
  return `${protocol}://${url.host}${path}${url.search}${url.hash}`;
}
