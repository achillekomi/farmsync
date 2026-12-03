// Security hardening (December 2026 review): plain-http redirect, weak PINs, the lock
// on "change my PIN", the lock that a day-long wait must not reset, the test e-mail
// limit, file types and the registry rule that rows never change farm.
import { describe, it, expect } from 'vitest';
import { exports } from 'cloudflare:workers';
import { env, admin, person, farm, push, mut, uuid, farmTeam, call, speciesId, batch, rnd } from './helpers.js';
import { weakPin, secretError } from '../../shared/validate.js';
import { TABLES, registryErrors } from '../../shared/tables.js';

describe('transport', () => {
  it('sends plain http to https, keeping the path', async () => {
    const res = await exports.default.fetch('http://sepopo.example.test/api/auth/status?x=1', { redirect: 'manual', headers: { 'x-forwarded-proto': 'http' } });
    expect(res.status).toBe(308);
    expect(res.headers.get('location')).toBe('https://sepopo.example.test/api/auth/status?x=1');
  });

  it('local development (no edge header) stays on http', async () => {
    expect((await exports.default.fetch('http://localhost/api/auth/status', { redirect: 'manual' })).status).toBe(200);
  });

  it('API answers are never sniffed', async () => {
    const r = await exports.default.fetch('https://farm.test/api/auth/status');
    expect(r.headers.get('x-content-type-options')).toBe('nosniff');
  });
});

describe('PINs', () => {
  it('refuses PINs anyone would try first', () => {
    for (const p of ['0000', '1111', '999999', '1234', '12345', '123456', '4321', '9876', '0123', '7890']) expect(weakPin(p)).toBe(true);
    for (const p of ['2580', '1379', '4826', '120395', '1122']) expect(weakPin(p)).toBe(false);
    expect(secretError('pin', '1234')).toMatch(/easy/);
  });

  it('the server answers weak_pin when a manager is given 1234', async () => {
    const a = await admin();
    const r = await call('POST', '/api/people', {
      token: a.token,
      body: { name: 'G', phone: `+2289${String(Math.floor(Math.random() * 1e7)).padStart(7, '0')}`, secret_kind: 'pin', secret: '1234', farm_id: await farm(), role: 'manager' },
    });
    expect(r.status).toBe(400);
    expect(r.body.code).toBe('weak_pin');
  });

  it('trying PINs through "change my PIN" locks the account like sign-in does', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    for (let i = 0; i < 4; i++) {
      const r = await call('POST', '/api/auth/secret', { token: m.token, body: { current: '000000', secret: '482913' } });
      expect(r.status).toBe(403);
    }
    const fifth = await call('POST', '/api/auth/secret', { token: m.token, body: { current: '000000', secret: '482913' } });
    expect(fifth.status).toBe(429);
    // Even the right PIN is refused while locked, here and at sign-in.
    expect((await call('POST', '/api/auth/secret', { token: m.token, body: { current: m.secret, secret: '482913' } })).status).toBe(429);
    expect((await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: m.secret }, ip: `10.9.${rnd()}` })).status).toBe(429);
  });

  it('waiting out a one-day lock does not restart from 15 minutes', async () => {
    const a = await admin();
    const m = await person(a, { farm_id: await farm() });
    const key = `acct:${m.id}`;
    const now = Date.now();
    // A one-day lock that ended a minute ago, after a failure a day and a minute ago.
    await env.DB.prepare('INSERT INTO login_failures (key, failures, locked_until, next_lock_ms, updated_at) VALUES (?, 0, ?, ?, ?)')
      .bind(key, now - 60000, 24 * 3600 * 1000, now - 24 * 3600 * 1000 - 60000)
      .run();
    for (let i = 0; i < 5; i++) await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: '000000' }, ip: `10.8.${rnd()}` });
    const r = await call('POST', '/api/auth/login', { body: { identifier: m.identifier, secret: m.secret }, ip: `10.8.${rnd()}` });
    expect(r.status).toBe(429);
    expect(r.body.retry_after_minutes).toBeGreaterThan(23 * 60);
  });
});

describe('test e-mail', () => {
  it('one a minute per farm, so the button can’t flood anyone', async () => {
    const a = await admin();
    const { farm_id, owner } = await farmTeam(a);
    await push(owner, [mut('farms', farm_id, { report_recipients: 'owner@farm.test' })]);
    await push(a, [mut('farms', farm_id, { report_from: 'rapport@farm.test' })]);
    const sent = [];
    const mailEnv = { ...env, EMAIL: { send: async (m) => (sent.push(m), { messageId: 'x' }) } };
    // The Worker's env has no EMAIL binding in tests: call the route with one.
    const { reportRoutes } = await import('../../src/cron.js');
    const { authenticate } = await import('../../src/auth.js');
    const go = async () => {
      const req = new Request('https://farm.test/api/report/test', {
        method: 'POST',
        headers: { authorization: `Bearer ${owner.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ farm_id }),
      });
      const { ctx } = await authenticate(req, mailEnv);
      return reportRoutes(req, mailEnv, ctx, '/api/report/test', 'POST');
    };
    expect((await go()).status).toBe(200);
    const again = await go();
    expect(again.status).toBe(429);
    expect((await again.json()).code).toBe('locked');
    expect(sent.length).toBe(1);
    // A minute later it works again, up to 10 a day.
    const key = `mailtest:${farm_id}`;
    await env.DB.prepare('UPDATE login_failures SET updated_at = updated_at - 61000 WHERE key = ?').bind(key).run();
    expect((await go()).status).toBe(200);
    await env.DB.prepare('UPDATE login_failures SET failures = 10, updated_at = updated_at - 61000 WHERE key = ?').bind(key).run();
    expect((await go()).status).toBe(429);
  });
});

describe('files and registry', () => {
  it('a file type must be a plain type/subtype (it becomes a response header)', async () => {
    const a = await admin();
    const { farm_id, manager } = await farmTeam(a);
    const b = uuid();
    const r = await push(manager, [
      mut('batches', b, batch(farm_id, await speciesId(farm_id))),
      mut('attachments', uuid(), { farm_id, parent_table: 'batches', parent_id: b, name: 'x.jpg', mime: 'image/jpeg\r\nset-cookie: a=b', size: 10 }),
      mut('attachments', uuid(), { farm_id, parent_table: 'batches', parent_id: b, name: 'y.jpg', mime: 'image/jpeg', size: 10 }),
    ]);
    expect(r.body.applied.length).toBe(2);
    expect(r.body.rejected[0].code).toBe('invalid');
  });

  it('every table that phones write keeps its farm forever', () => {
    expect(registryErrors()).toEqual([]);
    const moved = { ...TABLES.sales, immutableAfterCreate: [] };
    TABLES.__probe = moved;
    try {
      expect(registryErrors()).toContain('__probe: scope farm_id must be immutableAfterCreate');
    } finally {
      delete TABLES.__probe;
    }
  });
});
