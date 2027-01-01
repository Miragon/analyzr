import { defineConfig, devices } from '@playwright/test';

/**
 * Playwright tests against a running analyzr (server + built UI), e.g.
 * `pnpm db:up && pnpm build && node apps/server/src/main.ts`, then
 * `pnpm --filter @analyzr/web e2e`. ANALYZR_E2E_URL points elsewhere (default
 * http://127.0.0.1:7400). Without a reachable server every test that needs one
 * is skipped, and so is a test whose landscape the server lacks.
 *
 * `e2e:all` (ANALYZR_E2E_ALL=1) is what the CI runs, against a fresh stack:
 * every spec but the demo's and the screenshots', first the UI load guard,
 * which seeds the landscape the map's specs read. There a skipped test fails
 * the run (`e2e/no-skips.ts`), or a server that does not answer would pass.
 */
const all = process.env['ANALYZR_E2E_ALL'] === '1';
const FIRST = '**/ui-load.spec.ts';
// Pictures for the docs: glyphs at their own widths, as on a high-resolution screen; with Linux's
// hinting Chromium rounds them to whole pixels. Only then, since it moves text by a few pixels.
const pictures = process.env['ANALYZR_SCREENSHOTS_DIR'] ? ['--font-render-hinting=none'] : [];
const chrome = { ...devices['Desktop Chrome'], viewport: { width: 1440, height: 900 } };

export default defineConfig({
  testDir: 'e2e',
  fullyParallel: false,
  forbidOnly: all,
  workers: 1,
  retries: 0,
  reporter: all ? [['list'], ['./e2e/no-skips.ts']] : [['list']],
  timeout: 60_000,
  use: {
    baseURL: process.env['ANALYZR_E2E_URL'] ?? 'http://127.0.0.1:7400',
    trace: 'retain-on-failure',
    locale: 'de-DE',
    // Playwright's default is `--no-sandbox`.
    launchOptions: { chromiumSandbox: true, args: pictures },
  },
  projects: all
    ? [
        { name: 'landscape', testMatch: FIRST, use: chrome },
        {
          name: 'chromium',
          testIgnore: [FIRST, '**/demo.spec.ts', '**/screenshots.spec.ts'],
          use: chrome,
        },
      ]
    : [{ name: 'chromium', use: chrome }],
});
