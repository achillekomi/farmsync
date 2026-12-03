// Test helpers: call the Worker like a phone would, and build fixtures.
// Every credential is random and generated at runtime.
import { env, exports } from 'cloudflare:workers';
import { weakPin } from '../../shared/validate.js';

export { env };

export const rnd = () => crypto.randomUUID().slice(0, 8);
export const password = () => `pw-${crypto.randomUUID()}`;
// A random PIN the server accepts (never an easy one like 1111 or 1234).
export const pin = () => {
  for (;;) {
    const p = String(1000 + Math.floor(Math.random() * 900000)).slice(0, 6);
    if (!weakPin(p)) return p;
  }
};
export const phone = () => `+2289${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;

export async function call(method, path, { token, body, ip, headers = {} } = {}) {
  const h = { ...headers };
  if (token) h.authorization = `Bearer ${token}`;
  if (body !== undefined) h['content-type'] = 'application/json';
  if (ip) h['cf-connecting-ip'] = ip;
  const res = await exports.default.fetch(`https://farm.test${path}`, { method, headers: h, body: body === undefined ? undefined : JSON.stringify(body) });
  const text = await res.text();
  let json = null;
  try {
    json = JSON.parse(text);
  } catch {}
  return { status: res.status, body: json, text };
}

// Fresh database state per test file is not guaranteed, so each test creates its own
// people and farms with unique identifiers. The first admin is created once.
let adminPromise;
export function admin() {
  adminPromise ||= (async () => {
    const creds = { name: 'Admin', email: `admin-${rnd()}@farm.test`, password: password() };
    const st = await call('GET', '/api/auth/status');
    if (!st.body.needsSetup) throw new Error('database already has users');
    const r = await call('POST', '/api/auth/setup', { body: creds });
    if (r.status !== 200) throw new Error(`setup failed: ${r.text}`);
    return { ...creds, token: r.body.token, user: r.body.user };
  })();
  return adminPromise;
}

// Farms are normally created through sync; tests insert them directly.
export async function farm(name = `Farm ${rnd()}`) {
  const id = crypto.randomUUID();
  const now = Date.now();
  await env.DB.batch([
    env.DB.prepare("UPDATE counters SET value = value + 1 WHERE name = 'seq'"),
    env.DB.prepare(
      "INSERT INTO farms (id, name, created_at, updated_at, seq) VALUES (?, ?, ?, ?, (SELECT value FROM counters WHERE name = 'seq'))"
    ).bind(id, name, now, now),
  ]);
  return id;
}

// Creates a person through the API (as `by`) and signs them in.
export async function person(by, { farm_id, role = 'manager', kind, ...rest } = {}) {
  const usePin = (kind ?? (role === 'owner' ? 'password' : 'pin')) === 'pin';
  const secret = usePin ? pin() : password();
  const body = {
    name: `Person ${rnd()}`,
    ...(usePin ? { phone: phone() } : { email: `p-${rnd()}@farm.test` }),
    secret_kind: usePin ? 'pin' : 'password',
    secret,
    farm_id,
    role,
    ...rest,
  };
  const r = await call('POST', '/api/people', { token: by.token, body });
  if (r.status !== 201) throw new Error(`create person failed: ${r.text}`);
  const identifier = body.phone || body.email;
  const login = await call('POST', '/api/auth/login', { body: { identifier, secret }, ip: `10.0.${rnd()}` });
  if (login.status !== 200) throw new Error(`login failed: ${login.text}`);
  return { id: r.body.id, identifier, secret, token: login.body.token, user: login.body.user };
}

// ---------- sync helpers ----------
export const uuid = () => crypto.randomUUID();
export const mut = (table, row_id, fields, extra = {}) => ({ id: uuid(), table, row_id, fields, ...extra });
// A deletion, with the reason the server asks for.
export const del = (table, row_id, reason = 'Saisie en double') => mut(table, row_id, { deleted: 1 }, { reason });

export async function push(who, mutations) {
  return call('POST', '/api/sync/push', { token: who.token, body: { mutations } });
}

// Pulls everything from `since` until hasMore is false. Returns the rows and the calls made.
export async function pullAll(who, since = 0) {
  const rows = [];
  let cursor = since;
  let pages = 0;
  let last;
  for (;;) {
    const r = await call('GET', `/api/sync/pull?since=${cursor}`, { token: who.token });
    if (r.status !== 200) throw new Error(`pull failed: ${r.text}`);
    last = r.body;
    rows.push(...r.body.rows);
    cursor = r.body.cursor;
    pages++;
    if (!r.body.hasMore) break;
  }
  return { rows, cursor, pages, last };
}

export const ofTable = (rows, t) => rows.filter((r) => r._t === t);

// A farm with an owner and a manager, created by the admin through sync.
export async function farmTeam(a) {
  const farm_id = uuid();
  const r = await push(a, [mut('farms', farm_id, { name: `Farm ${rnd()}` })]);
  if (r.body.rejected.length) throw new Error(JSON.stringify(r.body.rejected));
  const owner = await person(a, { farm_id, role: 'owner' });
  const manager = await person(a, { farm_id, role: 'manager' });
  return { farm_id, owner, manager };
}

// ---------- livestock fixtures ----------
// A catalog row of a farm by name (farms get the template's catalogs when created).
export async function catalogId(table, farm_id, name) {
  const col = table === 'health_plan' ? 'intervention' : 'name';
  const r = await env.DB.prepare(`SELECT id FROM ${table} WHERE farm_id = ? AND ${col} = ? AND deleted = 0`).bind(farm_id, name).first();
  if (!r) throw new Error(`no ${table} ${name} on ${farm_id}`);
  return r.id;
}
export const speciesId = (farm_id, name = 'Poulet de chair') => catalogId('species', farm_id, name);

// Fields of a new batch (50 broilers that arrived on 1 November 2026 at 1 day old).
export const batch = (farm_id, species_id, extra = {}) => ({
  farm_id, code: `L-${rnd()}`, species_id, arrival_date: '2026-11-01', age_at_arrival_days: 1, initial_headcount: 50, ...extra,
});
let tagN = 0;
export const animal = (farm_id, species_id, extra = {}) => ({
  farm_id, tag: `P26-${String(++tagN + Math.floor(Math.random() * 9000)).padStart(4, '0')}`, species_id, sex: 'female', origin: 'bought', ...extra,
});
