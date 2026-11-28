// Serves the app's own pages at app://zamu from the renderer's build (apps/desktop/renderer/dist, the
// same folder inside the packaged app). A path with a file extension serves that file; every other path
// serves index.html, so the renderer routes on location.pathname. Until the renderer is built, a plain
// placeholder page stands in. The scheme is handled only in the app pages' session, so a server's pages
// can never load it.

import { readFile } from 'node:fs/promises';
import { extname, join, normalize, relative, sep } from 'node:path';
import type { Protocol } from 'electron';

export const APP_SCHEME = 'app';
export const APP_HOST = 'zamu';

/** Relative to the app's root (apps/desktop in development, the asar in a package). */
export const RENDERER_DIR = join('renderer', 'dist');

const MIME_TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
  '.map': 'application/json',
};

export const CONTENT_SECURITY_POLICY = [
  "default-src 'self'",
  "script-src 'self'",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self' data:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

export const PLACEHOLDER_HTML = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>Zamu</title>
<style>
  :root { color-scheme: light dark; font-family: system-ui, sans-serif; }
  body { margin: 0; min-height: 100vh; display: grid; place-items: center; background: Canvas; color: CanvasText; }
  main { max-width: 28rem; padding: 2rem; line-height: 1.5; }
</style>
</head>
<body>
<main>
  <h1>Zamu</h1>
  <p>The app's own pages aren't built yet. Run the renderer build, then reload this window.</p>
</main>
</body>
</html>
`;

/**
 * The file a request path serves, or 'index' for index.html, or null when the path tries to leave the
 * folder.
 */
export function resolveAppPath(rootDir: string, pathname: string): string | 'index' | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(pathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  if (extname(decoded) === '') return 'index';
  const file = normalize(join(rootDir, decoded));
  const inside = relative(rootDir, file);
  if (inside === '' || inside.startsWith('..') || inside.split(sep).includes('..')) return null;
  return file;
}

function respond(body: BodyInit | null, status: number, type?: string): Response {
  const headers = new Headers({
    'content-security-policy': CONTENT_SECURITY_POLICY,
    'x-content-type-options': 'nosniff',
    'cache-control': 'no-cache',
  });
  if (type) headers.set('content-type', type);
  return new Response(body, { status, headers });
}

export async function serveAppRequest(rootDir: string, requestUrl: string): Promise<Response> {
  const url = new URL(requestUrl);
  if (url.protocol !== `${APP_SCHEME}:` || url.host !== APP_HOST) return respond(null, 404);
  const resolved = resolveAppPath(rootDir, url.pathname);
  if (resolved === null) return respond(null, 404);
  const file = resolved === 'index' ? join(rootDir, 'index.html') : resolved;
  try {
    const data = await readFile(file);
    return respond(data, 200, MIME_TYPES[extname(file).toLowerCase()] ?? 'application/octet-stream');
  } catch {
    if (resolved === 'index') return respond(PLACEHOLDER_HTML, 200, MIME_TYPES['.html']);
    return respond(null, 404);
  }
}

/** Serves app://zamu in one session's protocol registry. */
export function handleAppProtocol(protocol: Protocol, rootDir: string): void {
  protocol.handle(APP_SCHEME, (request) => serveAppRequest(rootDir, request.url));
}
