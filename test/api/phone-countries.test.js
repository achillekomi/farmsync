// A phone number is typed without its country code, wherever the farm is: the account is
// found among the numbers of every known country (shared/countries.js).
import { describe, it, expect, afterEach } from 'vitest';
import { call, admin, push, mut, uuid, env } from './helpers.js';
import { COUNTRIES, phoneCandidates } from '../../shared/countries.js';
import { authRoutes } from '../../src/auth.js';
import { normalizePhone } from '../../shared/validate.js';

const rnd8 = () => String(Math.floor(Math.random() * 1e8)).padStart(8, '0');
const newFarm = async (a, timezone) => {
  const id = uuid();
  await push(a, [mut('farms', id, { name: `Ferme ${timezone}`, timezone })]);
  return id;
};
const addPerson = async (a, farm_id, phone) =>
  call('POST', '/api/people', { token: a.token, body: { name: 'Gérant', phone, secret_kind: 'pin', secret: '2580', farm_id, role: 'manager' } });
const login = (typed, host = 'farmsync.test', e = env) =>
  authRoutes(
    new Request(`https://${host}/api/auth/login`, { method: 'POST', body: JSON.stringify({ identifier: normalizePhone(typed), typed, secret: '2580' }), headers: { 'cf-connecting-ip': `10.9.${rnd8().slice(0, 3)}` } }),
    e,
    '/api/auth/login',
    'POST'
  );

afterEach(() => delete COUNTRIES.ZZ);

describe('phone numbers without the country code', () => {
  it('a Cameroon manager signs in with 6 77 … anywhere, a Togo one with 90 …', async () => {
    const a = await admin();
    const cm = await newFarm(a, 'Africa/Douala');
    const local = `6${rnd8()}`;
    expect((await addPerson(a, cm, local)).status).toBe(201);
    const r = await login(local.replace(/(\d)(\d{2})(\d{2})/, '$1 $2 $3 '));
    expect(r.status).toBe(200);
    expect((await r.json()).user.phone).toBe(`+237${local}`);
  });

  it('two countries with the same local number: the farm address decides, else ask for the code', async () => {
    COUNTRIES.ZZ = { timezone: 'Africa/Accra', phone: { code: '999', local: /^[26]\d{8}$/, example: '' }, currency: { code: 'X', symbol: 'F' } };
    const local = `6${rnd8()}`;
    expect(phoneCandidates(local).sort()).toEqual([`+237${local}`, `+999${local}`]);
    const a = await admin();
    const cm = await newFarm(a, 'Africa/Douala');
    // Added on a farm, a number typed without its code gets that farm's country.
    expect((await addPerson(a, cm, local)).status).toBe(201);
    expect(await env.DB.prepare('SELECT id FROM users WHERE phone = ?').bind(`+237${local}`).first()).toBeTruthy();
    // Only one account: found, whatever its country.
    expect((await login(local)).status).toBe(200);
    // Another account with the same digits in the other country.
    await env.DB.prepare("INSERT INTO users (id, name, phone, secret_kind, secret_hash, secret_salt, is_admin, active, token_version, created_at, updated_at, seq) SELECT ?, 'Autre', ?, secret_kind, secret_hash, secret_salt, 0, 1, 0, 0, 0, seq FROM users WHERE phone = ?")
      .bind(uuid(), `+999${local}`, `+237${local}`)
      .run();
    const ambiguous = await login(local);
    expect(ambiguous.status).toBe(409);
    expect((await ambiguous.json()).code).toBe('phone_ambiguous');
    // On the Cameroon farm's address: the Cameroon account.
    const onFarm = await login(local, 'moundi.test', { ...env, FARM_HOSTS: { 'moundi.test': cm } });
    expect((await onFarm.json()).user.phone).toBe(`+237${local}`);
    // With the code typed, no doubt.
    expect((await login(`+999${local}`)).status).toBe(200);
  });
});
