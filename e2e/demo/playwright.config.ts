// The demo recording at the top of the README and on zamu.dev (recording.spec.ts): `pnpm demo:recording`. A run
// of its own, apart from `pnpm e2e`: the server comes from server.ts, with the demo data of the site screenshots.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'recording.spec.ts',
  outputDir: '../../test-results/demo',
  globalSetup: './server.ts',
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 300_000,
  expect: { timeout: 15_000 },
  reporter: [['list']],
});
