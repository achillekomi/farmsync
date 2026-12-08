import { describe, it, expect } from 'vitest';
import { call, admin, farm, person, password, pin, phone, rnd, env } from './helpers.js';
import { registryErrors } from '../../shared/tables.js';
import { normalizePhone, parseIdentifier, check, R } from '../../shared/validate.js';
import { weeklyReports, weekStart } from '../../src/cron.js';

describe('registry and shared rules', () => {
  it('registry is consistent', () => {
    expect(registryErrors()).toEqual([]);
  });

  it('normalises Togo phone numbers to E.164', () => {
    expect(normalizePhone('90 12 34 56')).toBe('+22890123456');
    expect(normalizePhone('+228 90-12-34-56')).toBe('+22890123456');
    expect(normalizePhone('0022890123456')).toBe('+22890123456');
    expect(normalizePhone('22890123456')).toBe('+22890123456');
    expect(normalizePhone('123')).toBe(null);
  });

  it('normalises Cameroon phone numbers to E.164', () => {
    expect(normalizePhone('6 77 12 34 56')).toBe('+237677123456');
    expect(normalizePhone('222 12 34 56')).toBe('+237222123456');
    expect(normalizePhone('+237 6 77 12 34 56')).toBe('+237677123456');
    expect(normalizePhone('00237677123456')).toBe('+237677123456');
    expect(normalizePhone('237677123456')).toBe('+237677123456');
    // Togo numbers keep +228.
    expect(normalizePhone('90 12 34 56')).toBe('+22890123456');
    expect(parseIdentifier(' Toto@Farm.TEST ')).toEqual({ kind: 'email', value: 'toto@farm.test' });
  });

  it('checks dates, money, enums and lengths', () => {
    expect(check(R.date(), '2026-02-30')).toBeTruthy();
    expect(check(R.date(), '2026-02-28')).toBe(null);
    expect(check(R.money(), 125000)).toBe(null);
    expect(check(R.money(), 12.5)).toBeTruthy();
    expect(check(R.money(), -1)).toBeTruthy();
    expect(check(R.enum(['a']), 'b')).toBeTruthy();
    expect(check(R.text(3), 'abcd')).toBeTruthy();
  });
});

describe('setup', () => {
  it('creates the first admin once, then refuses', async () => {
    const a = await admin();
    expect(a.user.is_admin).toBe(1);
    const st = await call('GET', '/api/auth/status');
    expect(st.body.needsSetup).toBe(false);
    const again = await call('POST', '/api/auth/setup', { body: { name: 'X', email: `x-${rnd()}@farm.test`, password: password() } });
    expect(again.status).toBe(409);
  });

  it('never returns secrets', async () => {
    const a = await admin();
    expect(JSON.stringify(a.user)).not.toMatch(/secret_hash|secret_salt/);
  });
});

describe('sign-in', () => {
  it('works with e-mail + password and refuses a wrong password', async () => {
    const a = await admin();
    const ok = await call('POST', '/api/auth/login', { body: { identifier: a.email.toUpperCase(), secret: a.password }, ip: '10.1.0.1' });
    expect(ok.status).toBe(200);
    expect(ok.body.token).toBeTruthy();
    const bad = await call('POST', '/api/auth/login', { body: { identifier: a.email, secret: 'wrong-password' }, ip: '10.1.0.2' });
    expect(bad.status).toBe(401);
    expect(bad.body.code).toBe('bad_credentials');
  });

  it('works with a local phone number + PIN', async () => {
    const a = await admin();
    const f = await farm();
    const local = `9${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`;
    const code = pin();
    const r = await call('POST', '/api/people', {
      token: a.token,
      body: { name: 'Gérant', phone: local, secret_kind: 'pin', secret: code, farm_id: f, role: 'manager' },
    });
    expect(r.status).toBe(201);
    const login = await call('POST', '/api/auth/login', { body: { identifier: `${local.slice(0, 2)} ${local.slice(2)}`, secret: code }, ip: '10.1.0.3' });
    expect(login.status).toBe(200);
    expect(login.body.user.phone).toBe(`+228${local}`);
    expect(login.body.user.farms).toEqual([{ farm_id: f, role: 'manager' }]);
    expect(login.body.scope).toBe(`${f}:manager;r2`);
  });

  it('refuses a PIN for owners and admins', async () => {
    const a = await admin();
    const f = await farm();
    const r = await call('POST', '/api/people', {
      token: a.token,
      body: { name: 'O', phone: phone(), secret_kind: 'pin', secret: pin(), farm_id: f, role: 'owner' },
    });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('password_required');
    const weak = await call('POST', '/api/people', {
      token: a.token,
      body: { name: 'M', phone: phone(), secret_kind: 'pin', secret: '12', farm_id: f, role: 'manager' },
    });
    expect(weak.body.code).toBe('bad_secret');
  });

  it('locks an account after 5 failures, even with the right PIN, and keeps it locked', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    for (let i = 0; i < 4; i++) {
      const r = await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: '000000' }, ip: `10.2.${i}.1` });
      expect(r.status).toBe(401);
    }
    const fifth = await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: '000000' }, ip: '10.2.9.1' });
    expect(fifth.status).toBe(429);
    const right = await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: m.secret }, ip: '10.2.9.2' });
    expect(right.status).toBe(429);
    expect(right.body.retry_after_minutes).toBeGreaterThanOrEqual(14);
  });

  it('doubles the lock after a new lock', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    const fail5 = async () => {
      for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: '000000' }, ip: `10.3.${rnd()}` });
    };
    await fail5();
    // Pretend the first lock has passed.
    await env.DB.prepare("UPDATE login_failures SET locked_until = 1 WHERE key = ?").bind(`acct:${m.id}`).run();
    await fail5();
    const r = await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: m.secret }, ip: '10.3.9.9' });
    expect(r.status).toBe(429);
    expect(r.body.retry_after_minutes).toBeGreaterThanOrEqual(29);
  });

  it('locks an IP after many failures on unknown accounts', async () => {
    for (let i = 0; i < 30; i++) await call('POST', '/api/auth/login', { body: { identifier: `nobody-${i}@farm.test`, secret: 'x' }, ip: '10.4.0.1' });
    const r = await call('POST', '/api/auth/login', { body: { identifier: 'nobody@farm.test', secret: 'x' }, ip: '10.4.0.1' });
    expect(r.status).toBe(429);
  });

  it('a success clears the account failure count', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    for (let i = 0; i < 4; i++) await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: '000000' }, ip: `10.5.${i}` });
    expect((await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: m.secret }, ip: '10.5.8' })).status).toBe(200);
    for (let i = 0; i < 4; i++) await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: '000000' }, ip: `10.5.${i}` });
    expect((await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: m.secret }, ip: '10.5.9' })).status).toBe(200);
  });
});

describe('sessions', () => {
  it('a disabled person gets 403 at sign-in and 401 with their old token', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    const off = await call('PATCH', `/api/people/${m.id}`, { token: a.token, body: { active: false } });
    expect(off.status).toBe(200);
    const login = await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: m.secret }, ip: '10.6.0.1' });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('disabled');
    const me = await call('PATCH', '/api/auth/me', { token: m.token, body: { lang: 'ee' } });
    expect(me.status).toBe(401);
  });

  it('a reset PIN revokes existing tokens', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    expect((await call('PATCH', '/api/auth/me', { token: m.token, body: { lang: 'ee' } })).status).toBe(200);
    const newPin = pin();
    expect((await call('PATCH', `/api/people/${m.id}`, { token: a.token, body: { secret: newPin } })).status).toBe(200);
    expect((await call('PATCH', '/api/auth/me', { token: m.token, body: { lang: 'fr' } })).status).toBe(401);
    const login = await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: newPin }, ip: '10.7.0.1' });
    expect(login.status).toBe(200);
  });

  it('rejects a forged or garbage token', async () => {
    const a = await admin();
    const [h, p] = a.token.split('.');
    expect((await call('GET', '/api/people', { token: `${h}.${p}.AAAA` })).status).toBe(401);
    expect((await call('GET', '/api/people', { token: 'garbage' })).status).toBe(401);
  });

  it('changing your own secret signs out other sessions and returns a new token', async () => {
    const a = await admin();
    const o = await person(a, { farm_id: await farm(), role: 'owner' });
    const next = password();
    const r = await call('POST', '/api/auth/secret', { token: o.token, body: { current: o.secret, secret: next } });
    expect(r.status).toBe(200);
    expect((await call('GET', '/api/people', { token: o.token })).status).toBe(401);
    expect((await call('GET', '/api/people', { token: r.body.token })).status).toBe(200);
  });

  it('saves the language choice', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    const r = await call('PATCH', '/api/auth/me', { token: m.token, body: { lang: 'ee' } });
    expect(r.body.user.lang).toBe('ee');
    const k = await call('PATCH', '/api/auth/me', { token: m.token, body: { lang: 'kbp' } });
    expect(k.body.user.lang).toBe('kbp');
    expect((await call('PATCH', '/api/auth/me', { token: m.token, body: { lang: 'xx' } })).status).toBe(400);
  });
});

describe('people management', () => {
  it('a person can belong to two farms with a role on each', async () => {
    const a = await admin();
    const f1 = await farm();
    const f2 = await farm();
    const o = await person(a, { farm_id: f1, role: 'owner' });
    expect((await call('PUT', `/api/people/${o.id}/farms/${f2}`, { token: a.token, body: { role: 'viewer' } })).status).toBe(200);
    const login = await call('POST', '/api/auth/login', { body: { identifier: o.identifier, secret: o.secret }, ip: '10.8.0.1' });
    expect(login.body.user.farms.sort((x, y) => x.farm_id.localeCompare(y.farm_id))).toEqual(
      [
        { farm_id: f1, role: 'owner' },
        { farm_id: f2, role: 'viewer' },
      ].sort((x, y) => x.farm_id.localeCompare(y.farm_id))
    );
  });

  it('an owner manages people of their farm only', async () => {
    const a = await admin();
    const mine = await farm();
    const other = await farm();
    const o = await person(a, { farm_id: mine, role: 'owner' });

    const m = await person(o, { farm_id: mine, role: 'manager' });
    expect(m.user.farms).toEqual([{ farm_id: mine, role: 'manager' }]);

    const outside = await call('POST', '/api/people', {
      token: o.token,
      body: { name: 'X', phone: phone(), secret_kind: 'pin', secret: pin(), farm_id: other, role: 'manager' },
    });
    expect(outside.status).toBe(403);

    const mkAdmin = await call('POST', '/api/people', { token: o.token, body: { name: 'X', email: `x-${rnd()}@farm.test`, secret: password(), is_admin: true } });
    expect(mkAdmin.status).toBe(403);

    const list = await call('GET', '/api/people', { token: o.token });
    const ids = list.body.people.map((p) => p.id);
    expect(ids).toContain(m.id);
    expect(ids).not.toContain(a.user.id);
    expect(JSON.stringify(list.body)).not.toMatch(/secret_hash|secret_salt/);

    // Someone who also works on a farm the owner doesn't own can't be changed by them.
    const shared = await person(a, { farm_id: other, role: 'manager' });
    expect((await call('PUT', `/api/people/${shared.id}/farms/${mine}`, { token: a.token, body: { role: 'manager' } })).status).toBe(200);
    expect((await call('PATCH', `/api/people/${shared.id}`, { token: o.token, body: { secret: pin() } })).status).toBe(403);
    expect((await call('PATCH', `/api/people/${m.id}`, { token: o.token, body: { secret: pin() } })).status).toBe(200);
  });

  it('managers and viewers cannot manage people', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    expect((await call('GET', '/api/people', { token: m.token })).status).toBe(403);
  });

  it('removing a membership takes effect immediately on the next request', async () => {
    const a = await admin();
    const f = await farm();
    const o = await person(a, { farm_id: f, role: 'owner' });
    expect((await call('GET', '/api/people', { token: o.token })).status).toBe(200);
    expect((await call('DELETE', `/api/people/${o.id}/farms/${f}`, { token: a.token })).status).toBe(200);
    expect((await call('GET', '/api/people', { token: o.token })).status).toBe(403);
    const row = await env.DB.prepare('SELECT deleted FROM farm_members WHERE user_id = ? AND farm_id = ?').bind(o.id, f).first();
    expect(row.deleted).toBe(1);
  });

  it('refuses duplicate phone numbers', async () => {
    const a = await admin();
    const f = await farm();
    const p = phone();
    const body = { name: 'A', phone: p, secret_kind: 'pin', secret: pin(), farm_id: f, role: 'manager' };
    expect((await call('POST', '/api/people', { token: a.token, body })).status).toBe(201);
    expect((await call('POST', '/api/people', { token: a.token, body })).status).toBe(409);
  });
});

describe('weekly report job', () => {
  it('loops over every live farm', async () => {
    const f = await farm('Report farm');
    const reports = await weeklyReports(env, Date.UTC(2026, 11, 6, 19));
    const mine = reports.find((r) => r.farm_id === f);
    expect(mine.week).toBe('2026-11-30');
    expect(weekStart(Date.UTC(2026, 10, 30, 8))).toBe('2026-11-30');
  });
});
