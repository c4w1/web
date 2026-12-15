import { defineConfig, devices } from '@playwright/test';

/**
 * Browser tests (tests/e2e).
 *
 * - Librarian portal: the librarian API and Netlify Identity are stood in for inside each
 *   test (see tests/e2e/support/portal.ts), so no database, Identity instance or Netlify CLI
 *   is needed.
 * - Public pages, library search and the suggestion form: run against whatever site the
 *   tests point at.
 *
 * By default the tests run against `astro dev`. Set E2E_BASE_URL to test a deployed copy
 * instead, such as a Netlify deploy preview; tests that need Netlify itself (Forms,
 * Functions) only run then:
 *
 *   npx playwright install chromium   # once
 *   npm run test:e2e
 *   E2E_BASE_URL=https://deploy-preview-123--example.netlify.app npm run test:e2e
 */
const PORT = 4321;
const remote = process.env.E2E_BASE_URL?.replace(/\/+$/, '');

export default defineConfig({
  testDir: 'tests/e2e',
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? 'github' : 'list',
  use: {
    baseURL: remote ?? `http://localhost:${PORT}`,
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: remote
    ? undefined
    : {
        command: `npx astro dev --port ${PORT}`,
        url: `http://localhost:${PORT}/web/librarian/`,
        reuseExistingServer: !process.env.CI,
        timeout: 120_000,
      },
});
