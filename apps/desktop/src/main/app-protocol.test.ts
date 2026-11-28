import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { PLACEHOLDER_HTML, resolveAppPath, serveAppRequest } from './app-protocol';

describe('app:// pages', () => {
  let root: string;
  beforeAll(() => {
    root = mkdtempSync(join(tmpdir(), 'zamu-renderer-'));
    mkdirSync(join(root, 'assets'));
    writeFileSync(join(root, 'index.html'), '<!doctype html><div id="root"></div>');
    writeFileSync(join(root, 'assets', 'app.js'), 'console.log(1)');
  });
  afterAll(() => rmSync(root, { recursive: true, force: true }));

  it('serves index.html for page paths and files by extension', async () => {
    expect(resolveAppPath(root, '/settings/servers')).toBe('index');
    expect(resolveAppPath(root, '/assets/app.js')).toBe(join(root, 'assets', 'app.js'));
    const page = await serveAppRequest(root, 'app://zamu/settings');
    expect(page.status).toBe(200);
    expect(page.headers.get('content-type')).toContain('text/html');
    expect(page.headers.get('content-security-policy')).toContain("default-src 'self'");
    expect(await page.text()).toContain('id="root"');
    const script = await serveAppRequest(root, 'app://zamu/assets/app.js');
    expect(script.headers.get('content-type')).toContain('text/javascript');
  });

  it('never leaves the folder', async () => {
    expect(resolveAppPath(root, '/../../etc/passwd.txt')).toBeNull();
    expect(resolveAppPath(root, '/%2e%2e/%2e%2e/secret.txt')).toBeNull();
    expect(resolveAppPath(root, '/a%00.js')).toBeNull();
    expect(resolveAppPath(root, '/%E0%A4%A')).toBeNull();
    expect((await serveAppRequest(root, 'app://zamu/%2e%2e/x.js')).status).toBe(404);
    expect((await serveAppRequest(root, 'app://other/index.html')).status).toBe(404);
    expect((await serveAppRequest(root, 'app://zamu/missing.js')).status).toBe(404);
  });

  it('shows a placeholder until the renderer is built', async () => {
    const response = await serveAppRequest(join(root, 'nothing-here'), 'app://zamu/');
    expect(response.status).toBe(200);
    expect(await response.text()).toBe(PLACEHOLDER_HTML);
  });
});
