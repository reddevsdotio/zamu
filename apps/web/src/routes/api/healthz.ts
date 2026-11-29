import { createFileRoute } from '@tanstack/react-router';
import { createDb } from '@zamu/db';

// Liveness and readiness probe used by the Docker HEALTHCHECK, docker compose and CI, and the address check
// of Zamu for desktop, which reads `app` to tell a Zamu server from anything else and `version` to refuse
// servers older than it supports.
// 200 { status: "ok", version, app: "zamu" } when Postgres answers SELECT 1, 503 { status: "error", … }
// otherwise.

// The build replaces __ZAMU_VERSION__ with the release version (vite.config.ts, from ZAMU_VERSION); a build
// without one, and the tests, read 0.0.0-dev.
declare const __ZAMU_VERSION__: string | undefined;
const VERSION = typeof __ZAMU_VERSION__ === 'string' && __ZAMU_VERSION__ ? __ZAMU_VERSION__ : '0.0.0-dev';

const DB_TIMEOUT_MS = 2_000;

let pool: ReturnType<typeof createDb>['pool'] | undefined;

// A small dedicated pool, so the probe answers quickly when Postgres is down and never waits
// behind application queries.
function getPool() {
  if (!pool) {
    const url = process.env.DATABASE_URL;
    if (!url) throw new Error('DATABASE_URL is not set');
    pool = createDb(url, {
      max: 1,
      connectionTimeoutMillis: DB_TIMEOUT_MS,
      query_timeout: DB_TIMEOUT_MS,
    }).pool;
    // An idle connection that breaks (Postgres restart) emits 'error' on the pool; without a listener
    // that would crash the server. The next probe reconnects.
    pool.on('error', (error) => console.error('healthz: idle database connection failed:', error.message));
  }
  return pool;
}

// Connection errors such as ECONNREFUSED arrive as an AggregateError with an empty message.
function describe(error: unknown): string {
  if (!(error instanceof Error)) return String(error);
  const code = (error as { code?: unknown }).code;
  return error.message || (typeof code === 'string' ? code : error.name);
}

function json(status: 'ok' | 'error', code: number) {
  return Response.json(
    { status, version: VERSION, app: 'zamu' },
    { status: code, headers: { 'cache-control': 'no-store' } },
  );
}

export const Route = createFileRoute('/api/healthz')({
  server: {
    handlers: {
      GET: async () => {
        try {
          await getPool().query('SELECT 1');
          return json('ok', 200);
        } catch (error) {
          console.error('healthz: database check failed:', describe(error));
          return json('error', 503);
        }
      },
    },
  },
});
