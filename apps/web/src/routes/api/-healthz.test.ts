// GET /api/healthz: 200 with the version and app name while Postgres answers, 503 with the same fields when
// it doesn't, never cached. The tests have no build define, so the version reads 0.0.0-dev, as a server
// built without ZAMU_VERSION does. The 200 case needs the Postgres of `pnpm test`.
import { afterEach, describe, expect, it, vi } from 'vitest';

const TEST_DATABASE_URL =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/postgres';
const savedUrl = process.env.DATABASE_URL;

/** A fresh copy of the route (its pool is per module) against `databaseUrl`. */
async function healthz(databaseUrl: string): Promise<Response> {
  process.env.DATABASE_URL = databaseUrl;
  vi.resetModules();
  const { Route } = await import('./healthz');
  const handlers = Route.options.server?.handlers as unknown as Record<string, () => Promise<Response>>;
  const get = handlers.GET;
  if (!get) throw new Error('no GET handler');
  return get();
}

afterEach(() => {
  if (savedUrl === undefined) delete process.env.DATABASE_URL;
  else process.env.DATABASE_URL = savedUrl;
});

describe('GET /api/healthz', () => {
  it('answers 200 with status, version and app while Postgres answers', async () => {
    const response = await healthz(TEST_DATABASE_URL);
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'ok', version: '0.0.0-dev', app: 'zamu' });
  });

  it('answers 503 with the same fields when Postgres does not', async () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const response = await healthz('postgres://postgres:postgres@127.0.0.1:1/none');
    expect(response.status).toBe(503);
    expect(response.headers.get('cache-control')).toBe('no-store');
    expect(await response.json()).toEqual({ status: 'error', version: '0.0.0-dev', app: 'zamu' });
    expect(error).toHaveBeenCalledWith('healthz: database check failed:', expect.any(String));
    error.mockRestore();
  });
});
