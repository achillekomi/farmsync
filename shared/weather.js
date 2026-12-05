// Weather alerts by farm: the forecast of the farm's position (Open-Meteo, fetched by
// the server every evening, src/weather.js) turned into alerts for the owner's dashboard,
// the Sunday report and the manager's Today screen. Pure functions over plain rows,
// shared by the phone and the Worker.

// What counts as bad weather for the farm (Togo: rainy seasons and harmattan heat).
export const HEAVY_RAIN_MM = 30; // rain over the day: flooded paths and plots, wet feed
export const STRONG_GUST_KMH = 50; // gusts: roofs of the pens, polytanks, shade nets
export const HEAT_C = 35; // highest temperature: heat stress, above all for poultry

// The Open-Meteo request for one position: today and the next seven days, in Lomé time.
export const OPEN_METEO_URL = 'https://api.open-meteo.com/v1/forecast';
export const DAILY = ['weather_code', 'temperature_2m_max', 'temperature_2m_min', 'precipitation_sum', 'precipitation_probability_max', 'wind_speed_10m_max', 'wind_gusts_10m_max'];
export const FORECAST_DAYS = 8;

export function forecastUrl(farm) {
  const q = new URLSearchParams({
    latitude: String(farm.latitude),
    longitude: String(farm.longitude),
    daily: DAILY.join(','),
    timezone: farm.timezone || 'Africa/Lome',
    forecast_days: String(FORECAST_DAYS),
    wind_speed_unit: 'kmh',
  });
  return `${OPEN_METEO_URL}?${q}`;
}

export const hasPosition = (farm) => Number.isFinite(farm?.latitude) && Number.isFinite(farm?.longitude);

const num = (v, min, max) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? Math.round(v * 10) / 10 : null);

// Open-Meteo's answer as one row per day: { date, rain_mm, rain_chance, wind_kmh,
// gust_kmh, temp_max_c, temp_min_c, weather_code }. Missing or odd values become null.
export function parseForecast(body) {
  const d = body?.daily;
  if (!d || !Array.isArray(d.time)) return [];
  const at = (k, i) => (Array.isArray(d[k]) ? d[k][i] : null);
  return d.time
    .map((date, i) => ({
      date,
      rain_mm: num(at('precipitation_sum', i), 0, 10000),
      rain_chance: num(at('precipitation_probability_max', i), 0, 100) === null ? null : Math.round(at('precipitation_probability_max', i)) / 100,
      wind_kmh: num(at('wind_speed_10m_max', i), 0, 1000),
      gust_kmh: num(at('wind_gusts_10m_max', i), 0, 1000),
      temp_max_c: num(at('temperature_2m_max', i), -100, 100),
      temp_min_c: num(at('temperature_2m_min', i), -100, 100),
      weather_code: Number.isInteger(at('weather_code', i)) && at('weather_code', i) >= 0 && at('weather_code', i) <= 1000 ? at('weather_code', i) : null,
    }))
    .filter((r) => typeof r.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.date));
}

// What is bad in one day's forecast: [{ kind: 'rain' | 'wind' | 'heat', value }].
export function badWeather(f) {
  const out = [];
  if (f.rain_mm != null && f.rain_mm >= HEAVY_RAIN_MM) out.push({ kind: 'rain', value: f.rain_mm });
  if (f.gust_kmh != null && f.gust_kmh >= STRONG_GUST_KMH) out.push({ kind: 'wind', value: f.gust_kmh });
  if (f.temp_max_c != null && f.temp_max_c >= HEAT_C) out.push({ kind: 'heat', value: f.temp_max_c });
  return out;
}

const nextDay = (day) => {
  const d = new Date(`${day}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + 1);
  return d.toISOString().slice(0, 10);
};

// The bad weather of today and tomorrow at the farm: [{ date, when: 'today' | 'tomorrow',
// kind, value }]. Nothing when the farm has no position.
export function weatherAlerts(d, farm, day) {
  if (!hasPosition(farm)) return [];
  const tomorrow = nextDay(day);
  const out = [];
  for (const f of (d.rows.weather_forecasts || []).filter((r) => r.farm_id === farm.id && (r.date === day || r.date === tomorrow)).sort((a, b) => a.date.localeCompare(b.date)))
    for (const b of badWeather(f)) out.push({ date: f.date, when: f.date === day ? 'today' : 'tomorrow', ...b });
  return out;
}

// One alert as a sentence, with `t(key, vars)` of the caller (keys weather.a.*).
export function weatherText(a, t, fmtNumber, fmtDate) {
  const when = t(`weather.${a.when}`, { date: fmtDate(a.date).slice(0, 5) });
  return t(`weather.a.${a.kind}`, { when, n: fmtNumber(Math.round(a.value)) });
}
