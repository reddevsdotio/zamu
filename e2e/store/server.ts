// Global setup of the store screenshots (playwright.config.ts in this folder): a Zamu server with the demo data,
// on its own. It starts a throwaway Postgres container on a free port, applies the migrations, runs the dev seed
// (the Northwind workspace, without the second one), gives PAY-120 a work record through the agent's key, and
// starts the built web server on a free port. The returned teardown stops the server and removes the container.
//
// The spec reads the server's address from STORE_BASE_URL, and STORE_AGENT_KEY has the key of claude-dev, for
// the demo recording (e2e/demo). E2E_SKIP_BUILD=1 reuses the web and desktop builds;
// otherwise both are built first. No worker runs: the seed writes everything the screens show.
import { type ChildProcess, execFileSync, spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { createWriteStream, existsSync, mkdirSync } from 'node:fs';
import { createServer } from 'node:net';
import { join } from 'node:path';
import { repoRoot } from '../stack';

export const storeWorkspace = { name: 'Northwind', slug: 'northwind' };
export const storeAdmin = { email: 'ana@example.com', password: 'store-password-1234' };

const webDir = join(repoRoot, 'apps', 'web');
const webEntry = join(webDir, '.output', 'server', 'index.mjs');
const tsx = join(repoRoot, 'node_modules', '.bin', process.platform === 'win32' ? 'tsx.cmd' : 'tsx');
const logDir = join(repoRoot, 'test-results');

/** The task the work-record shot shows, and what its agent wrote on it. */
const workRecord = {
  task: 'PAY-120',
  criteria: [
    'A payout the bank rejects with a temporary error is sent again',
    'Retries back off from 1 minute to 6 hours, 8 attempts at most',
    'Permanent errors (closed account, invalid IBAN) are never retried',
  ],
  doneItems: ['Unit tests for the retry schedule', 'Payout log shows each attempt with the bank response'],
  plan: [
    '1. Classify the bank responses into temporary and permanent errors.',
    '2. Store the attempt count and the next run on the payout row.',
    '3. A job picks up due retries every minute, with exponential backoff capped at 6 hours.',
    '4. Log each attempt with the bank response, so support can answer merchants.',
  ].join('\n'),
};

function log(message: string): void {
  console.log(`[store] ${message}`);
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

function docker(args: string[]): string {
  return execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

async function until(what: string, check: () => Promise<boolean> | boolean, timeoutMs = 120_000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (await check()) return;
    await new Promise((resolve) => setTimeout(resolve, 500));
  }
  throw new Error(`${what} within ${timeoutMs / 1000} s`);
}

/** The agent's REST call in the store workspace. */
async function asAgent(key: string, method: 'PATCH' | 'POST', path: string, body: unknown): Promise<void> {
  const response = await fetch(`${process.env.STORE_BASE_URL}/api/v1${path}`, {
    method,
    headers: {
      authorization: `Bearer ${key}`,
      'x-zamu-workspace': storeWorkspace.slug,
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`${method} ${path}: ${response.status} ${await response.text()}`);
}

export default async function globalSetup(): Promise<() => Promise<void>> {
  if (process.env.E2E_SKIP_BUILD !== '1') {
    for (const app of ['web', 'zamu-desktop']) {
      log(`building ${app}`);
      execFileSync('pnpm', ['--filter', app, 'build'], {
        cwd: repoRoot,
        stdio: ['ignore', 'ignore', 'inherit'],
      });
    }
  }
  if (!existsSync(webEntry))
    throw new Error(`The web server is not built (${webEntry}): run pnpm --filter web build`);

  const container = `zamu-store-${randomBytes(4).toString('hex')}`;
  let web: ChildProcess | undefined;
  const teardown = async () => {
    if (web && web.exitCode === null) {
      web.kill();
      await new Promise((resolve) => web?.once('exit', resolve));
    }
    try {
      docker(['rm', '-f', container]);
    } catch {
      // Already gone.
    }
  };

  try {
    log(`starting Postgres (${container})`);
    docker([
      'run',
      '-d',
      '--rm',
      '--name',
      container,
      '-e',
      'POSTGRES_PASSWORD=postgres',
      '-e',
      'POSTGRES_DB=zamu',
      '-p',
      '127.0.0.1::5432',
      'postgres:18',
    ]);
    const dbPort = docker(['port', container, '5432/tcp']).split('\n')[0]?.split(':').pop();
    // The image's init server listens on the socket only, so a TCP answer means the real server is up.
    await until('Postgres did not start', () => {
      try {
        docker(['exec', container, 'pg_isready', '-h', '127.0.0.1', '-U', 'postgres', '-d', 'zamu']);
        return true;
      } catch {
        return false;
      }
    });

    const port = await freePort();
    const baseURL = `http://localhost:${port}`;
    process.env.STORE_BASE_URL = baseURL;
    const env = {
      ...process.env,
      DATABASE_URL: `postgres://postgres:postgres@127.0.0.1:${dbPort}/zamu`,
      BETTER_AUTH_SECRET: 'store-screenshots-only-secret-0123456789abcdef',
      BETTER_AUTH_URL: baseURL,
      PUBLIC_URL: baseURL,
      PORT: String(port),
    };

    log('applying the migrations');
    execFileSync(tsx, ['scripts/migrate.ts'], {
      cwd: join(repoRoot, 'packages', 'db'),
      env,
      stdio: ['ignore', 'ignore', 'inherit'],
    });

    log(`seeding the ${storeWorkspace.name} workspace`);
    const seeded = execFileSync(tsx, ['src/server/scripts/dev-seed.ts'], {
      cwd: webDir,
      env: {
        ...env,
        SEED_WORKSPACE: storeWorkspace.name,
        SEED_SECOND_WORKSPACE: '0',
        SEED_ADMIN_EMAIL: storeAdmin.email,
        SEED_ADMIN_PASSWORD: storeAdmin.password,
      },
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
    const agentKey = /^export ZAMU_API_KEY=(\S+)$/m.exec(seeded)?.[1];
    if (!agentKey) throw new Error('the seed printed no ZAMU_API_KEY');
    process.env.STORE_AGENT_KEY = agentKey;

    mkdirSync(logDir, { recursive: true });
    const serverLog = createWriteStream(join(logDir, 'store-server.log'));
    log(`starting the web server at ${baseURL} (log: test-results/store-server.log)`);
    web = spawn(process.execPath, [webEntry], { cwd: webDir, env, stdio: ['ignore', 'pipe', 'pipe'] });
    web.stdout?.pipe(serverLog);
    web.stderr?.pipe(serverLog);
    await until('The web server did not answer /api/healthz', async () => {
      if (web?.exitCode !== null) throw new Error(`the web server exited with ${web?.exitCode}`);
      try {
        return (await fetch(`${baseURL}/api/healthz`)).ok;
      } catch {
        return false;
      }
    });

    // The seed leaves PAY-120 without criteria or a plan; its agent writes them, then checks every item.
    const path = `/tasks/${workRecord.task}`;
    await asAgent(agentKey, 'PATCH', path, {
      addCriteria: workRecord.criteria,
      addDoneItems: workRecord.doneItems,
      plan: workRecord.plan,
    });
    await asAgent(agentKey, 'PATCH', path, {
      checkCriteria: workRecord.criteria.map((_, index) => index + 1),
      checkDoneItems: workRecord.doneItems.map((_, index) => index + 1),
    });
    log('the server is ready');
  } catch (error) {
    await teardown();
    throw error;
  }
  return teardown;
}
