// Field rules shared by the Worker and the phone. Pure functions, no imports, so the
// same file runs in both places (the browser gets a copy in public/shared/).
//
// A rule is a plain object: { type, ...options }. check(rule, value) returns null when
// the value is acceptable, or a short English sentence (the server's rejection reason).
// Every value that passes is safe to bind in D1 (string, integer, finite number or null).
import { phoneWithCountry } from './countries.js';

export const ID_RE = /^[A-Za-z0-9-]{8,64}$/;
export const DATE_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
export const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
export const PHONE_RE = /^\+[1-9]\d{6,14}$/;
export const PIN_RE = /^\d{4,6}$/;
export const MAX_MONEY = 1e12; // F CFA; far above any farm amount, well inside JS safe integers

export const isId = (v) => typeof v === 'string' && ID_RE.test(v);

// A real calendar date, not only the right shape (rejects 2026-02-30).
// The error code of a secretError() message.
export const secretCode = (err) => (err === WEAK_PIN ? 'weak_pin' : 'bad_secret');

export function isDate(v) {
  if (typeof v !== 'string' || !DATE_RE.test(v)) return false;
  const d = new Date(`${v}T00:00:00Z`);
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === v;
}

// Rule builders, so registry entries stay short and readable.
export const R = {
  id: (o) => ({ type: 'id', ...o }),
  text: (max, o) => ({ type: 'text', max, ...o }),
  enum: (values, o) => ({ type: 'enum', values, ...o }),
  int: (min, max, o) => ({ type: 'int', min, max, ...o }),
  num: (min, max, o) => ({ type: 'num', min, max, ...o }),
  money: (o) => ({ type: 'money', min: 0, max: MAX_MONEY, ...o }),
  date: (o) => ({ type: 'date', ...o }),
  bool: (o) => ({ type: 'bool', ...o }),
  // A list of e-mail addresses separated by commas, spaces or new lines.
  emails: (maxCount, o) => ({ type: 'emails', max: maxCount, ...o }),
  // Several choices among `values`, stored as "fr,ee,en" (at least one, no repeats).
  list: (values, o) => ({ type: 'list', values, ...o }),
};

// The choices of a list column ("fr,ee,en" → ['fr', 'ee', 'en']).
export const splitList = (s) => (typeof s === 'string' ? s.split(',').filter(Boolean) : []);

// Splits a list of e-mail addresses as typed (commas, semicolons, spaces, new lines).
export const splitEmails = (s) => (typeof s === 'string' ? s.split(/[\s,;]+/).filter(Boolean) : []);

// `label` is only used in messages; it defaults to the column name with spaces.
export function check(rule, value, label = 'value') {
  if (value === null) return rule.nullable === false ? `${label} is required` : null;
  switch (rule.type) {
    case 'id':
      return isId(value) ? null : `${label} is not a valid reference`;
    case 'text': {
      if (typeof value !== 'string') return `${label} must be text`;
      const min = rule.min ?? 0;
      if (value.trim().length < min) return min > 1 ? `${label} must be at least ${min} characters` : `${label} is required`;
      if (value.length > rule.max) return `${label} must be at most ${rule.max} characters`;
      if (rule.pattern && !new RegExp(rule.pattern).test(value)) return `${label} is not in the right format`;
      return null;
    }
    case 'enum':
      return rule.values.includes(value) ? null : `${label} is not an allowed choice`;
    case 'int':
    case 'money':
      if (!Number.isInteger(value)) return rule.type === 'money' ? `${label} must be a whole amount in F CFA` : `${label} must be a whole number`;
      if (value < (rule.min ?? -Number.MAX_SAFE_INTEGER) || value > (rule.max ?? Number.MAX_SAFE_INTEGER)) return `${label} is out of range`;
      return null;
    case 'num':
      if (typeof value !== 'number' || !Number.isFinite(value)) return `${label} must be a number`;
      if (value < (rule.min ?? -Infinity) || value > (rule.max ?? Infinity)) return `${label} is out of range`;
      return null;
    case 'date':
      return isDate(value) ? null : `${label} must be a date (YYYY-MM-DD)`;
    case 'bool':
      return value === 0 || value === 1 ? null : `${label} must be yes or no`;
    case 'emails': {
      if (typeof value !== 'string' || value.length > 2000) return `${label} must be a list of e-mail addresses`;
      const list = splitEmails(value);
      if (list.length > rule.max) return `${label}: at most ${rule.max} addresses`;
      const bad = list.find((e) => !EMAIL_RE.test(e) || e.length > 200);
      return bad ? `${label}: ${bad.slice(0, 60)} is not a valid e-mail address` : null;
    }
    case 'list': {
      if (typeof value !== 'string' || value.length > 200) return `${label} must be a list of choices`;
      const list = splitList(value);
      if (!list.length) return `${label}: choose at least one`;
      if (new Set(list).size !== list.length || list.some((v) => !rule.values.includes(v))) return `${label} is not an allowed choice`;
      return null;
    }
    default:
      return `${label} has an unknown type`;
  }
}

// ---------- sign-in identifiers ----------

// Phone numbers are stored in E.164. A local number of a known country gets its code
// (8 digits: Togo +228; 9 digits from 6 or 2: Cameroon +237; shared/countries.js).
// Returns null when the input can't be a phone number.
export function normalizePhone(input) {
  if (typeof input !== 'string') return null;
  let s = input.trim().replace(/[\s().-]/g, '');
  if (s.startsWith('00')) s = `+${s.slice(2)}`;
  if (/^\d+$/.test(s)) s = phoneWithCountry(s) || s;
  return PHONE_RE.test(s) ? s : null;
}

export function normalizeEmail(input) {
  if (typeof input !== 'string') return null;
  const s = input.trim().toLowerCase();
  return s.length <= 200 && EMAIL_RE.test(s) ? s : null;
}

// What a person types in the single "E-mail or phone" field.
export function parseIdentifier(input) {
  if (typeof input !== 'string') return null;
  if (input.includes('@')) {
    const email = normalizeEmail(input);
    return email ? { kind: 'email', value: email } : null;
  }
  const phone = normalizePhone(input);
  return phone ? { kind: 'phone', value: phone } : null;
}

// PINs anyone would try first: one digit repeated (0000, 111111) or digits in a row
// (1234, 123456, 9876, 7890).
export const WEAK_PIN = 'This PIN is too easy to guess';
export function weakPin(pin) {
  return /^(\d)\1+$/.test(pin) || '01234567890123'.includes(pin) || '98765432109876'.includes(pin);
}

// Owners and admins use a password; managers and viewers may use a 4–6 digit PIN.
// Returns null, WEAK_PIN, or another short English sentence.
export function secretError(kind, secret) {
  if (kind === 'pin') {
    if (typeof secret !== 'string' || !PIN_RE.test(secret)) return 'PIN must be 4 to 6 digits';
    return weakPin(secret) ? WEAK_PIN : null;
  }
  if (kind === 'password')
    return typeof secret === 'string' && secret.length >= 8 && secret.length <= 200 ? null : 'Password must be 8 to 200 characters';
  return 'Choose a password or a PIN';
}

// Profile photo: a small square JPEG as a data URL (the phone makes it 160 px wide).
export const PROFILE_PHOTO_MAX = 40000;
const PROFILE_PHOTO_RE = /^data:image\/jpeg;base64,[A-Za-z0-9+/]+={0,2}$/;
export const isProfilePhoto = (v) => typeof v === 'string' && v.length <= PROFILE_PHOTO_MAX && PROFILE_PHOTO_RE.test(v);
