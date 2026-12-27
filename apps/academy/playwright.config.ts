import { defineConfig, devices } from '@playwright/test';

// Node 20.6+ native .env loader — makes NEXT_PUBLIC_SUPABASE_URL /
// SUPABASE_SERVICE_ROLE_KEY available to test files' Node-side setup code
// (Next.js loads .env.local itself for the spawned `pnpm start`, but
// Playwright's own process does not).
try {
  process.loadEnvFile('.env.local');
} catch {
  // Missing .env.local (e.g. CI providing real env vars directly) is fine.
}

// E2E_PORT / NEXT_DIST_DIR let several runs share one machine (one `next build` output per run).
const PORT = process.env.E2E_PORT ?? '3011';

export default defineConfig({
  testDir: './e2e',
  // Tells the local database it is a test database, so the messaging simulators answer (e2e/global-setup.ts).
  globalSetup: './e2e/global-setup.ts',
  fullyParallel: true,
  // One time limit for every test (audit TEST-01). Measured on a full run: the slowest test took 22 s
  // and 95 in 100 took under 10 s, so 60 s leaves room for a slower machine. A test that needs more
  // is one to split or speed up; if the machines get slower, raise this number, not single tests.
  // The one exception times an export against its own promise (e2e/async-excel-export.spec.ts).
  timeout: 60_000,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 2 : 0,
  // CI additionally writes an HTML report so a failure is debuggable from
  // the uploaded artifact, not just the log — 'list' alone (still used
  // locally) prints nothing to disk. The JSON report is read by scripts/report-flaky.mjs, which
  // names every test that only passed on a retry, so that the retries above hide nothing.
  reporter: process.env.CI ? [['list'], ['html', { open: 'never' }], ['json', { outputFile: 'playwright-results.json' }]] : 'list',
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: `pnpm exec next start --port ${PORT}`,
    // Shows the simulators the tests drive; real schools never see them (lib/test-tools.ts).
    env: { ACADEMY_TEST_TOOLS: '1' },
    url: `http://127.0.0.1:${PORT}`,
    // Refusing to bind a busy port fails loudly unless REUSE_EXISTING_SERVER is explicitly set
    reuseExistingServer: process.env.REUSE_EXISTING_SERVER === 'true',
    timeout: 60_000,
  },
});
