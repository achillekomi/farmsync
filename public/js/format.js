// Money, dates and sizes, formatted the same way everywhere.
// Money is an integer in F CFA; business dates are YYYY-MM-DD in the farm's time zone.

import { t, intlLocale } from './i18n.js';
import { COUNTRIES, DEFAULT_COUNTRY, countryOf } from '../shared/countries.js';

// The country of the farms shown (shared/countries.js): their time zone and money
// symbol, set from the farms at each render (app.js); Togo when they differ or are unknown.
export let FARM_TZ = COUNTRIES[DEFAULT_COUNTRY].timezone;
let MONEY_SYMBOL = COUNTRIES[DEFAULT_COUNTRY].currency.symbol;
export function setFarmCountry(farms) {
  const countries = [...new Set((farms || []).map(countryOf))];
  const p = COUNTRIES[countries.length === 1 ? countries[0] : DEFAULT_COUNTRY];
  FARM_TZ = p.timezone;
  MONEY_SYMBOL = p.currency.symbol;
}

// 125000 -> "125 000 F". Integers only: money is never a float.
export function formatMoney(n) {
  if (n === null || n === undefined || n === '') return '';
  const v = Math.round(Number(n));
  const sign = v < 0 ? '-' : '';
  return `${sign}${String(Math.abs(v)).replace(/\B(?=(\d{3})+(?!\d))/g, ' ')} ${MONEY_SYMBOL}`;
}

// "125 000", "125000 F", "125.000" -> 125000; null when it isn't a whole amount.
export function parseMoney(s) {
  const clean = String(s ?? '').replace(/[\s  .,]|F|CFA/gi, '');
  return /^\d{1,13}$/.test(clean) ? Number(clean) : null;
}

// Today's date in the farm's time zone, as YYYY-MM-DD (never from UTC on the phone).
export function today(tz = FARM_TZ) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
}

// "2026-12-01" -> "01/12/2026"
export const formatDate = (d) => (d && /^\d{4}-\d{2}-\d{2}$/.test(d) ? d.split('-').reverse().join('/') : '');

// "2026-12-01" -> "mar. 1 déc." (short, for lists), in the person's language.
export function formatDay(d) {
  if (!d) return '';
  return new Date(`${d}T12:00:00Z`).toLocaleDateString(intlLocale(), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' });
}

// A server or phone timestamp (ms) as a short relative time.
export function relTime(ts) {
  if (!ts) return t('time.never');
  const s = Math.round((Date.now() - ts) / 1000);
  if (s < 45) return t('time.now');
  if (s < 3600) return t('time.min', { n: Math.round(s / 60) });
  if (s < 86400) return t('time.hours', { n: Math.round(s / 3600) });
  return new Date(ts).toLocaleDateString(intlLocale(), { day: 'numeric', month: 'short', timeZone: FARM_TZ });
}

export function formatBytes(n) {
  if (n < 1024) return `${n} o`;
  if (n < 1024 * 1024) return `${Math.round(n / 1024)} Ko`;
  return `${(n / 1024 / 1024).toFixed(1).replace('.', ',')} Mo`;
}

// 2.5 -> "2,5"; 1250 -> "1 250" (French style; up to 2 decimals).
export function formatNumber(n, digits = 2) {
  if (n === null || n === undefined || n === '' || !Number.isFinite(Number(n))) return '';
  return Number(n).toLocaleString(intlLocale(), { maximumFractionDigits: digits }).replace(/ | /g, ' ');
}

// An age in days, as people say it: "17 j", "5 mois", "2 ans".
export function formatAge(days) {
  if (days === null || days === undefined) return '';
  if (days < 60) return t('age.days', { n: days });
  if (days < 730) return t('age.months', { n: Math.floor(days / 30.4) });
  return t('age.years', { n: Math.floor(days / 365.25) });
}
