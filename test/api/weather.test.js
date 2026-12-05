// Weather alerts by farm: the farm's position (farm settings), the evening forecast
// from Open-Meteo saved by the server (src/weather.js), and the alerts it raises
// (shared/weather.js) on the dashboard and in the Sunday report.
import { describe, it, expect, vi, afterEach } from 'vitest';
import { env, admin, push, mut, farmTeam, pullAll, ofTable } from './helpers.js';
import { parseForecast, badWeather, weatherAlerts, forecastUrl, HEAVY_RAIN_MM, STRONG_GUST_KMH, HEAT_C } from '../../shared/weather.js';
import { alertsOf, weeklyReport } from '../../shared/report.js';
import { updateForecasts } from '../../src/weather.js';
import { translator, farmData } from '../../src/cron.js';

const t = translator('fr');
const NOW = Date.parse('2026-12-06T18:00:00Z'); // a Sunday evening

// Open-Meteo's daily answer for 3 days from 2026-12-06.
const answer = (o = {}) => ({
  latitude: 6.5,
  longitude: 1.2,
  timezone: 'Africa/Lome',
  daily: {
    time: ['2026-12-06', '2026-12-07', '2026-12-08'],
    weather_code: [3, 95, 1],
    temperature_2m_max: [31.2, 37.4, 30],
    temperature_2m_min: [23.1, 24, 22],
    precipitation_sum: [0, 42.6, 0.2],
    precipitation_probability_max: [5, 90, 10],
    wind_speed_10m_max: [12, 30, 10],
    wind_gusts_10m_max: [25, 64.8, 20],
    ...o,
  },
});

const fakeFetch = (body, status = 200) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async () => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } }));

afterEach(() => vi.restoreAllMocks());

async function farmAt(lat = 6.53711, lon = 1.21345) {
  const a = await admin();
  const team = await farmTeam(a);
  const r = await push(team.owner, [mut('farms', team.farm_id, { latitude: lat, longitude: lon })]);
  expect(r.body.rejected).toEqual([]);
  return { a, ...team };
}

describe('weather alerts', () => {
  it('reads Open-Meteo’s answer and finds the bad weather', () => {
    const days = parseForecast(answer());
    expect(days).toHaveLength(3);
    expect(days[1]).toEqual({ date: '2026-12-07', rain_mm: 42.6, rain_chance: 0.9, wind_kmh: 30, gust_kmh: 64.8, temp_max_c: 37.4, temp_min_c: 24, weather_code: 95 });
    expect(parseForecast({})).toEqual([]);
    expect(parseForecast(answer({ precipitation_sum: [null, 'x', -1] })).map((d) => d.rain_mm)).toEqual([null, null, null]);
    expect(badWeather(days[0])).toEqual([]);
    expect(badWeather(days[1]).map((b) => b.kind)).toEqual(['rain', 'wind', 'heat']);
    expect(badWeather({ rain_mm: HEAVY_RAIN_MM, gust_kmh: STRONG_GUST_KMH - 1, temp_max_c: HEAT_C }).map((b) => b.kind)).toEqual(['rain', 'heat']);
    const url = new URL(forecastUrl({ latitude: 6.53711, longitude: 1.21345 }));
    expect(url.origin + url.pathname).toBe('https://api.open-meteo.com/v1/forecast');
    expect(url.searchParams.get('latitude')).toBe('6.53711');
    expect(url.searchParams.get('timezone')).toBe('Africa/Lome');
    expect(url.searchParams.get('forecast_days')).toBe('8'); // today and the next 7 days
    expect(url.searchParams.get('daily')).toContain('wind_gusts_10m_max');
  });

  it('lets the owner set the position, not the manager, and checks the range', async () => {
    const { farm_id, owner, manager } = await farmAt();
    const row = await env.DB.prepare('SELECT latitude, longitude FROM farms WHERE id = ?').bind(farm_id).first();
    expect(row).toEqual({ latitude: 6.53711, longitude: 1.21345 });
    expect((await push(manager, [mut('farms', farm_id, { latitude: 7 })])).body.rejected).toHaveLength(1);
    expect((await push(owner, [mut('farms', farm_id, { latitude: 91 })])).body.rejected).toHaveLength(1);
    expect((await push(owner, [mut('farms', farm_id, { longitude: 'east' })])).body.rejected).toHaveLength(1);
  });

  it('saves each farm’s forecast every evening and sends it to everyone on the farm', async () => {
    const { farm_id, manager, owner } = await farmAt();
    const other = await farmTeam(await admin()); // no position: no forecast
    const fetch = fakeFetch(answer());
    const done = await updateForecasts(env, NOW);
    expect(done[farm_id]).toBe(3);
    expect(done[other.farm_id]).toBeUndefined();
    expect(fetch.mock.calls.some(([u]) => String(u).includes('latitude=6.53711'))).toBe(true);

    const pulled = ofTable((await pullAll(manager)).rows, 'weather_forecasts');
    expect(pulled.filter((r) => r.farm_id === farm_id).map((r) => r.date)).toEqual(['2026-12-06', '2026-12-07', '2026-12-08']);
    expect(ofTable((await pullAll(other.manager)).rows, 'weather_forecasts').filter((r) => r.farm_id === farm_id)).toEqual([]);

    // The next evening's forecast replaces the same days, and phones get the new values.
    const { cursor } = await pullAll(owner);
    fakeFetch(answer({ precipitation_sum: [0, 5, 0] }));
    await updateForecasts(env, NOW);
    const again = ofTable((await pullAll(owner, cursor)).rows, 'weather_forecasts');
    expect(again.find((r) => r.date === '2026-12-07').rain_mm).toBe(5);
    const { n } = await env.DB.prepare('SELECT COUNT(*) AS n FROM weather_forecasts WHERE farm_id = ?').bind(farm_id).first();
    expect(n).toBe(3);

    // Phones can't write the forecast.
    const r = await push(owner, [mut('weather_forecasts', `${farm_id}-2026-12-07`, { farm_id, date: '2026-12-07', rain_mm: 0 })]);
    expect(r.body.rejected[0].code).toBe('readonly_table');
  });

  it('keeps going when Open-Meteo fails, and fills only missing farms during the day', async () => {
    const { farm_id } = await farmAt();
    fakeFetch({ error: true }, 500);
    expect((await updateForecasts(env, NOW))[farm_id]).toBe('error');
    let fetch = fakeFetch(answer());
    expect((await updateForecasts(env, NOW, { onlyMissing: true }))[farm_id]).toBe(3);
    fetch.mockClear();
    fetch = fakeFetch(answer());
    expect((await updateForecasts(env, NOW, { onlyMissing: true }))[farm_id]).toBeUndefined();
    expect(fetch.mock.calls.filter(([u]) => String(u).includes('latitude=6.53711'))).toEqual([]);
  });

  it('raises the alerts of today and tomorrow on the dashboard and in the Sunday report', async () => {
    const { farm_id } = await farmAt();
    fakeFetch(answer());
    await updateForecasts(env, NOW);
    const farm = await env.DB.prepare('SELECT * FROM farms WHERE id = ?').bind(farm_id).first();
    const d = await farmData(env, farm_id);
    const w = weatherAlerts(d, farm, '2026-12-06');
    expect(w.map((a) => `${a.when}:${a.kind}`)).toEqual(['tomorrow:rain', 'tomorrow:wind', 'tomorrow:heat']);
    const texts = alertsOf(d, farm, '2026-12-06', t).map((a) => a.text);
    expect(texts).toContain('Forte pluie prévue demain (07/12) : 43 mm');
    expect(texts).toContain('Vent fort prévu demain (07/12) : rafales à 65 km/h');
    expect(texts).toContain('Forte chaleur prévue demain (07/12) : 37 °C');
    expect(weeklyReport(d, farm, '2026-12-06', t).text).toContain('• Forte pluie prévue demain (07/12) : 43 mm');
    // The next day, the same forecast is today's; the day after, it's gone.
    expect(weatherAlerts(d, farm, '2026-12-07').map((a) => a.when)).toEqual(['today', 'today', 'today']);
    expect(weatherAlerts(d, farm, '2026-12-09')).toEqual([]);
    // A farm whose position was removed shows no weather.
    expect(weatherAlerts(d, { ...farm, latitude: null }, '2026-12-06')).toEqual([]);
  });
});
