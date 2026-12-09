// End-to-end tests: two browser contexts act as two phones against `wrangler dev`.
// Each run uses a fresh local D1/R2 state and a random AUTH_SECRET (never a file).
import { defineConfig, devices } from '@playwright/test';
import { randomBytes } from 'node:crypto';

const PORT = 8790;
const STATE = `.wrangler/e2e-${Date.now()}`;
const SECRET = randomBytes(32).toString('hex');
// wrangler dev doesn't reach Open-Meteo: the forecast it pretends (src/weather.js), with
// heavy rain, strong wind and heat tomorrow (Africa/Lome is UTC+0).
const day = (n) => new Date(Date.now() + n * 86400000).toISOString().slice(0, 10);
const WEATHER = JSON.stringify({
  daily: {
    time: [0, 1, 2, 3, 4, 5, 6, 7].map(day),
    weather_code: [3, 95, 1, 61, 1, 2, 80, 1],
    temperature_2m_max: [31, 37.4, 30, 29, 32, 33, 30, 31],
    temperature_2m_min: [23, 24, 22, 22, 23, 23, 22, 23],
    precipitation_sum: [0, 42.6, 0, 14, 0, 0, 6, 0],
    precipitation_probability_max: [5, 90, 10, 70, 5, 10, 40, 5],
    wind_speed_10m_max: [12, 30, 10, 14, 9, 11, 12, 10],
    wind_gusts_10m_max: [25, 64.8, 20, 30, 18, 22, 25, 20],
  },
});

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
  // wrangler dev has no vision model: every photo of the scale reads 0.24 kg (src/scale.js),
  // and no weather: the forecast is WEATHER above.
// wrangler dev gives every request the host of the first route (sepopo.efermes.com):
// FARM_HOSTS is emptied so the local app keeps every farm.
  webServer: {
    command: `npx wrangler d1 migrations apply farmsync-db --local --persist-to ${STATE} && npx wrangler dev --local --port ${PORT} --persist-to ${STATE} --var AUTH_SECRET:${SECRET} --var SCALE_TEST_ANSWER:0.24 --var FARM_HOSTS:{} --var PASSKEY_DEV_ORIGINS:http://localhost:${PORT} --var 'WEATHER_TEST_ANSWER:${WEATHER}'`,
    url: `http://localhost:${PORT}/api/auth/status`,
    timeout: 120000,
    reuseExistingServer: false,
  },
});
