// Global setup of the site screenshots (playwright.config.ts in this folder). It takes the server of the store
// screenshots (e2e/store/server.ts: a throwaway Postgres, the migrations, the dev seed as Northwind), moves the
// seeded data to SITE_CLOCK with story.ts, and starts a second web server on the same database whose clock
// stands still at that time (freeze-clock.ts). The pictures show clock times and dates, so without this every
// run would change all of them. The returned teardown stops both servers and removes the container.
//
// The spec reads the server's address from SITE_BASE_URL. E2E_SKIP_BUILD=1 reuses the web build.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { createWriteStream } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { repoRoot } from '../stack';
import startStoreServer from '../store/server';

/** The moment of every picture: a Wednesday morning, UTC. In the past, so a write of today stands out. */
export const SITE_CLOCK = '2026-11-18T09:53:00.000Z';

const webDir = join(repoRoot, 'apps', 'web');
const tsx = join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');

function log(message: string): void {
  console.log(`[site] ${message}`);
}

function docker(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

/** Names of the running Postgres containers of store/server.ts. */
function storeContainers(): string[] {
  return docker(['ps', '--filter', 'name=^zamu-store-', '--format', '{{.Names}}'])
    .split('\n')
    .filter(Boolean);
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = createServer();
    server.once('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const address = server.address();
      server.close(() => (typeof address === 'object' && address ? resolve(address.port) : reject()));
    });
  });
}

/**
 * The server of the store screenshots with what story.ts adds, written as if the seed ran at `clock`. Builds the
 * web app first unless E2E_SKIP_BUILD=1. The demo recording (e2e/demo) starts from here too, with the clock at
 * the present. STORE_BASE_URL has the address of the server, and `stop` removes it with its database.
 */
export async function startStory(clock: string): Promise<{ databaseUrl: string; stop: () => Promise<void> }> {
  if (process.env.E2E_SKIP_BUILD !== '1') {
    log('building web');
    execFileSync('pnpm', ['--filter', 'web', 'build'], {
      cwd: repoRoot,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
    // The store server would build the desktop app too, which these pictures don't show.
    process.env.E2E_SKIP_BUILD = '1';
  }

  const before = new Set(storeContainers());
  const stop = await startStoreServer();
  try {
    const [container, ...others] = storeContainers().filter((name) => !before.has(name));
    if (!container || others.length > 0) {
      throw new Error(
        'another run of the store or site screenshots or the demo recording started at the same time: run them in turn',
      );
    }
    const dbPort = docker(['port', container, '5432/tcp']).split('\n')[0]?.split(':').pop();
    const databaseUrl = `postgres://postgres:postgres@127.0.0.1:${dbPort}/zamu`;
    log(`moving the demo data to ${clock}`);
    execFileSync(tsx, [join(repoRoot, 'e2e', 'site', 'story.ts')], {
      cwd: repoRoot,
      env: { ...process.env, SITE_DATABASE_URL: databaseUrl, SITE_CLOCK: clock },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
    return { databaseUrl, stop };
  } catch (error) {
    await stop();
    throw error;
  }
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  const { databaseUrl, stop: stopStoreServer } = await startStory(SITE_CLOCK);
  let web: ChildProcess | undefined;
  const teardown = async () => {
    if (web && web.exitCode === null) {
      web.kill();
      await new Promise((resolve) => web?.once('exit', resolve));
    }
    await stopStoreServer();
  };

  try {
    const port = await freePort();
    const baseURL = `http://localhost:${port}`;
    process.env.SITE_BASE_URL = baseURL;
    log(`starting the web server at ${baseURL} (log: test-results/site-server.log)`);
    const serverLog = createWriteStream(join(repoRoot, 'test-results', 'site-server.log'));
    web = spawn(
      process.execPath,
      [
        '--import',
        join(repoRoot, 'e2e', 'site', 'freeze-clock.ts'),
        join(webDir, '.output/server/index.mjs'),
      ],
      {
        cwd: webDir,
        env: {
          ...process.env,
          DATABASE_URL: databaseUrl,
          BETTER_AUTH_SECRET: 'site-screenshots-only-secret-0123456789abcdef',
          BETTER_AUTH_URL: baseURL,
          PUBLIC_URL: baseURL,
          PORT: String(port),
          SITE_CLOCK,
        },
        stdio: ['ignore', 'pipe', 'pipe'],
      },
    );
    web.stdout?.pipe(serverLog);
    web.stderr?.pipe(serverLog);
    const deadline = performance.now() + 60_000;
    for (;;) {
      if (web.exitCode !== null) throw new Error(`the web server exited with ${web.exitCode}`);
      const healthy = await fetch(`${baseURL}/api/healthz`).then(
        (response) => response.ok,
        () => false,
      );
      if (healthy) break;
      if (performance.now() > deadline) throw new Error('the web server did not answer within 60 s');
      await new Promise((resolve) => setTimeout(resolve, 250));
    }
    log('the server is ready');
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}
