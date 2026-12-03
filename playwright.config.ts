import { defineConfig, devices } from '@playwright/test'

/**
 * SPEC §7 is graded by a script driving a real browser, so the browser suite runs against a
 * real build served over HTTP rather than against the dev server only. `browser-qa` owns
 * test/browser/; this config is factory infrastructure.
 *
 * BASE: set SIM_TARGET=dev to drive the Vite dev server instead of the production bundle —
 * §7 requires the hooks present in both, so the suite is run twice.
 */
const useDev = process.env.SIM_TARGET === 'dev'
const port = useDev ? 5173 : 4173

export default defineConfig({
  testDir: './test/browser',
  fullyParallel: false,
  workers: 1,
  reporter: [['list']],
  timeout: 60_000,
  expect: { timeout: 10_000 },
  use: {
    baseURL: `http://localhost:${port}`,
    ...devices['Desktop Chrome'],
    channel: 'chromium',
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: useDev ? 'npm run dev' : 'npm run build && npm run preview',
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 180_000,
  },
})
