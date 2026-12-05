// The weather forecast of every farm that has a position (farm settings, latitude and
// longitude), from Open-Meteo (free, no key). Every evening at 18:00 Africa/Lome
// (WEATHER_CRON, wrangler.toml) the forecast of today and the next seven days is saved in
// weather_forecasts, one row per farm and day; phones receive it with the next sync and
// show the alerts (shared/weather.js): heavy rain, strong wind, heat. The Sunday report
// (19:00) uses the forecast saved an hour before.
//
// A farm whose position was just set gets its forecast at the next run of the job every
// 4 hours (src/index.js), without waiting for the evening.

import { bumpSeq, CUR_SEQ } from './http.js';
import { forecastUrl, parseForecast, hasPosition } from '../shared/weather.js';

// The evening schedule; must match the one in wrangler.toml.
export const WEATHER_CRON = '0 18 * * *';
const TIMEOUT_MS = 15000;

const today = (now) => new Date(now).toISOString().slice(0, 10); // Africa/Lome is UTC+0
const tomorrow = (now) => today(now + 86400000);

async function fetchForecast(env, farm) {
  // End-to-end tests only (wrangler dev must not reach the internet): the answer to pretend.
  const fake = env.WEATHER_TEST_ANSWER;
  if (fake) return parseForecast(typeof fake === 'string' ? JSON.parse(fake) : fake);
  const res = await fetch(forecastUrl(farm), { signal: AbortSignal.timeout(TIMEOUT_MS), headers: { accept: 'application/json' } });
  if (!res.ok) throw new Error(`Open-Meteo answered ${res.status}`);
  return parseForecast(await res.json());
}

const COLS = ['rain_mm', 'rain_chance', 'wind_kmh', 'gust_kmh', 'temp_max_c', 'temp_min_c', 'weather_code'];

// Saves one farm's forecast. Returns the number of days saved.
export async function saveForecast(env, farm, days, now = Date.now()) {
  if (!days.length) return 0;
  const stmts = [];
  for (const f of days) {
    stmts.push(bumpSeq(env.DB));
    stmts.push(
      env.DB.prepare(
        `INSERT INTO weather_forecasts (id, farm_id, date, ${COLS.join(', ')}, created_at, updated_at, seq)
         VALUES (?, ?, ?, ${COLS.map(() => '?').join(', ')}, ?, ?, ${CUR_SEQ})
         ON CONFLICT (id) DO UPDATE SET ${COLS.map((c) => `${c} = excluded.${c}`).join(', ')}, deleted = 0, updated_at = excluded.updated_at, seq = excluded.seq`
      ).bind(`${farm.id}-${f.date}`, farm.id, f.date, ...COLS.map((c) => f[c] ?? null), now, now)
    );
  }
  await env.DB.batch(stmts);
  return days.length;
}

// The forecast of every farm with a position; with `onlyMissing`, only the farms that
// have no forecast for tomorrow yet (a position set during the day). One farm failing
// never stops the others. Returns { farm id: days saved | 'error' }.
export async function updateForecasts(env, now = Date.now(), { onlyMissing = false } = {}) {
  const { results } = await env.DB.prepare(
    'SELECT id, name, latitude, longitude, timezone FROM farms WHERE deleted = 0 AND is_template = 0 AND latitude IS NOT NULL AND longitude IS NOT NULL ORDER BY name'
  ).all();
  const done = {};
  for (const farm of results.filter(hasPosition)) {
    if (onlyMissing) {
      const has = await env.DB.prepare('SELECT 1 FROM weather_forecasts WHERE id = ? AND deleted = 0').bind(`${farm.id}-${tomorrow(now)}`).first();
      if (has) continue;
    }
    try {
      done[farm.id] = await saveForecast(env, farm, await fetchForecast(env, farm), now);
    } catch (err) {
      console.error('weather forecast failed', farm.id, err?.message || err);
      done[farm.id] = 'error';
    }
  }
  return done;
}
