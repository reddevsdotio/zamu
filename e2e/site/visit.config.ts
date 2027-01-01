// What a visit to zamu.dev leaves in the browser and sends out (visit.spec.ts): `pnpm site:visit`. A run of its own,
// apart from `pnpm e2e`. It needs no server: the spec answers https://zamu.dev from the built files.
import { defineConfig, devices } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  testMatch: 'visit.spec.ts',
  outputDir: '../../test-results/site-visit',
  fullyParallel: true,
  retries: 0,
  forbidOnly: Boolean(process.env.CI),
  timeout: 30_000,
  reporter: [['list']],
  use: {
    ...devices['Desktop Chrome'],
    // The site's analytics script sends nothing from a browser that a program drives. Without this flag the page
    // would see one here, and the spec could not watch the events leave.
    launchOptions: { args: ['--disable-blink-features=AutomationControlled'] },
    trace: 'retain-on-failure',
  },
});
