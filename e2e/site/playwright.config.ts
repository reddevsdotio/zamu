// Screenshots of the web app for the landing page of zamu.dev (screenshots.spec.ts): `pnpm site:screenshots`. A
// run of its own, apart from `pnpm e2e`: the server comes from server.ts, with the demo data at a fixed time.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'screenshots.spec.ts',
  outputDir: '../../test-results/site',
  globalSetup: './server.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
  use: { trace: 'retain-on-failure' },
});
