// Global setup of the demo recording (playwright.config.ts in this folder). It builds the CLI, then starts the
// server of the site screenshots without their fixed clock: the seeded Northwind workspace and what
// e2e/site/story.ts adds, dated as if the seed ran now. The recording writes to the server while it runs, and
// those changes carry the time of the run, so the rest of the data has to be from today as well.
//
// The spec reads the server's address from DEMO_BASE_URL and the agent's key from STORE_AGENT_KEY.
// E2E_SKIP_BUILD=1 reuses the web and CLI builds.
import { execFileSync } from 'node:child_process';
import { startStory } from '../site/server';
import { repoRoot } from '../stack';

export default async function globalSetup(): Promise<() => Promise<void>> {
  if (process.env.E2E_SKIP_BUILD !== '1') {
    console.log('[demo] building the CLI');
    execFileSync('pnpm', ['--filter', '@zamu/cli', 'build'], {
      cwd: repoRoot,
      stdio: ['ignore', 'ignore', 'inherit'],
    });
  }
  const { stop } = await startStory(new Date().toISOString());
  process.env.DEMO_BASE_URL = process.env.STORE_BASE_URL;
  return stop;
}
