import { describe, expect, it, vi } from 'vitest';
import { checkServer, isSupportedServerVersion } from './server-check';

const answer = (body: unknown, status = 200) => vi.fn(async () => Response.json(body, { status }));

describe('isSupportedServerVersion', () => {
  it('needs 0.14.0 or later, or a local build', () => {
    expect(isSupportedServerVersion('0.14.0')).toBe(true);
    expect(isSupportedServerVersion('0.13.0')).toBe(false);
    expect(isSupportedServerVersion('0.14.2')).toBe(true);
    expect(isSupportedServerVersion('1.0.0')).toBe(true);
    expect(isSupportedServerVersion('0.14.0-rc.1')).toBe(true);
    expect(isSupportedServerVersion('0.0.0-dev')).toBe(true);
    expect(isSupportedServerVersion('0.12.9')).toBe(false);
    expect(isSupportedServerVersion('garbage')).toBe(false);
  });
});

describe('checkServer', () => {
  it('accepts a Zamu server and returns its origin and version', async () => {
    const fetchFn = answer({ status: 'ok', version: '0.14.0', app: 'zamu' });
    await expect(checkServer('projects.northwind.test/w/acme', fetchFn)).resolves.toEqual({
      ok: true,
      url: 'https://projects.northwind.test',
      version: '0.14.0',
    });
    expect(fetchFn).toHaveBeenCalledWith('https://projects.northwind.test/api/healthz', expect.anything());
  });

  it('reads a server from before the version field as too old', async () => {
    await expect(checkServer('a.test', answer({ status: 'ok' }))).resolves.toEqual({
      ok: false,
      reason: 'too-old',
    });
    await expect(
      checkServer('a.test', answer({ status: 'ok', version: '0.12.0', app: 'zamu' })),
    ).resolves.toEqual({
      ok: false,
      reason: 'too-old',
      version: '0.12.0',
    });
  });

  it('tells another app from a Zamu server', async () => {
    await expect(checkServer('a.test', answer({ status: 'ok', app: 'grafana' }))).resolves.toEqual({
      ok: false,
      reason: 'not-zamu',
    });
    await expect(checkServer('a.test', answer({ healthy: true }))).resolves.toMatchObject({
      reason: 'not-zamu',
    });
    await expect(
      checkServer(
        'a.test',
        vi.fn(async () => new Response('<html>')),
      ),
    ).resolves.toMatchObject({
      reason: 'not-zamu',
    });
  });

  it('reports what does not answer, or is no address, as unreachable', async () => {
    await expect(
      checkServer(
        'a.test',
        vi.fn(async () => Promise.reject(new TypeError('fetch failed'))),
      ),
    ).resolves.toEqual({ ok: false, reason: 'unreachable' });
    const fetchFn = vi.fn();
    await expect(checkServer('ftp://a.test', fetchFn)).resolves.toEqual({ ok: false, reason: 'unreachable' });
    expect(fetchFn).not.toHaveBeenCalled();
  });
});
