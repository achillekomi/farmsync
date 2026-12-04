// End-to-end tests: two browser contexts act as two phones against `wrangler dev`.
// Each run uses a fresh local D1/R2 state and a random AUTH_SECRET (never a file).
import { defineConfig, devices } from '@playwright/test';
import { randomBytes } from 'node:crypto';

const PORT = 8790;
const STATE = `.wrangler/e2e-${Date.now()}`;
const SECRET = randomBytes(32).toString('hex');

export default defineConfig({
  testDir: 'test/e2e',
  timeout: 120000,
  expect: { timeout: 15000 },
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: `http://localhost:${PORT}`,
    ...devices['Pixel 7'],
    viewport: { width: 390, height: 844 },
    locale: 'fr-FR',
    timezoneId: 'Africa/Lome',
    trace: 'off',
  },
  projects: [{ name: 'chromium', use: { browserName: 'chromium' } }],
  // wrangler dev has no vision model: every photo of the scale reads 0.24 kg (src/scale.js).
// wrangler dev gives every request the host of the first route (sepopo.efermes.com):
// FARM_HOSTS is emptied so the local app keeps every farm.
  webServer: {
    command: `npx wrangler d1 migrations apply farmsync-db --local --persist-to ${STATE} && npx wrangler dev --local --port ${PORT} --persist-to ${STATE} --var AUTH_SECRET:${SECRET} --var SCALE_TEST_ANSWER:0.24 --var FARM_HOSTS:{}`,
    url: `http://localhost:${PORT}/api/auth/status`,
    timeout: 120000,
    reuseExistingServer: false,
  },
});
