// Store screenshots of Zamu for desktop (screenshots.spec.ts): `pnpm store:screenshots`. A run of its own, apart
// from `pnpm e2e`: the server comes from server.ts, with the demo data, instead of the compose stack.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'screenshots.spec.ts',
  outputDir: '../../test-results/store',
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
