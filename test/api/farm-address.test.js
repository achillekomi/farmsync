// A farm's own address (pama.efermes.com) shows and changes only that farm, even for an
// admin or for an owner of several farms, so nothing typed there lands in another farm.
import { describe, it, expect } from 'vitest';
import { env, admin, person, mut, uuid, farmTeam } from './helpers.js';
import { farmOfHost, makeCtx, loadMemberships, authenticate, authRoutes } from '../../src/auth.js';
import { handlePull, handlePush } from '../../src/sync.js';
import { adminRoutes } from '../../src/admin.js';

const ctxOn = async (who, onlyFarm) => {
  const user = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(who.user.id).first();
  return makeCtx(user, await loadMemberships(env.DB, user.id), null, onlyFarm);
};
const pull = (ctx) => handlePull(new URL('https://x.test/api/sync/pull?since=0'), env, ctx);
const farmsIn = (body) => new Set(body.rows.filter((r) => r.farm_id || r._t === 'farms').map((r) => (r._t === 'farms' ? r.id : r.farm_id)));
const newWorker = (farm_id) => mut('workers', uuid(), { farm_id, name: 'Kossi', role: 'worker', pay_type: 'daily' });

describe('one farm per address', () => {
  it('reads the farm of an address from FARM_HOSTS', () => {
    const e = { FARM_HOSTS: { 'pama.efermes.com': ' f-pama ' } };
    expect(farmOfHost(e, 'pama.efermes.com')).toBe('f-pama');
    expect(farmOfHost(e, 'PAMA.efermes.com')).toBe('f-pama');
    expect(farmOfHost(e, 'farmsync.example.workers.dev')).toBe(null);
    expect(farmOfHost({ FARM_HOSTS: JSON.stringify({ 'a.test': 'f-a' }) }, 'a.test')).toBe('f-a');
    expect(farmOfHost({ FARM_HOSTS: 'not json' }, 'a.test')).toBe(null);
    expect(farmOfHost({}, 'a.test')).toBe(null);
  });

  it('a farm’s address tells the sign-in screen its country code', async () => {
    const a = await admin();
    const cm = uuid();
    await (await import('./helpers.js')).push(a, [mut('farms', cm, { name: 'Moundi', timezone: 'Africa/Douala' })]);
    const tg = await farmTeam(a);
    const e = { ...env, FARM_HOSTS: { 'moundi.test': cm, 'pama.test': tg.farm_id } };
    const status = async (host) => (await authRoutes(new Request(`https://${host}/api/auth/status`), e, '/api/auth/status', 'GET')).json();
    expect((await status('moundi.test')).phoneCode).toBe('237');
    expect((await status('pama.test')).phoneCode).toBe('228');
    expect((await status('farmsync.workers.dev')).phoneCode).toBe(null);
  });

  it('an admin on a farm’s address receives only that farm', async () => {
    const a = await admin();
    const one = await farmTeam(a);
    const two = await farmTeam(a);
    const everywhere = farmsIn(await pull(await ctxOn(a, null)));
    expect(everywhere.has(one.farm_id) && everywhere.has(two.farm_id)).toBe(true);
    const ctx = await ctxOn(a, one.farm_id);
    const here = farmsIn(await pull(ctx));
    expect([...here]).toEqual([one.farm_id]);
    expect(ctx.scopeKey).toBe(`admin@${one.farm_id}`);
  });

  it('an admin on a farm’s address can’t change another farm', async () => {
    const a = await admin();
    const one = await farmTeam(a);
    const two = await farmTeam(a);
    const ctx = await ctxOn(a, one.farm_id);
    const res = await handlePush({ mutations: [newWorker(one.farm_id), newWorker(two.farm_id)] }, env, ctx);
    expect(res.body.applied.length).toBe(1);
    expect(res.body.rejected.map((r) => r.code)).toEqual(['forbidden']);
    // No new farm from a farm's address either.
    const farm = await handlePush({ mutations: [mut('farms', uuid(), { name: 'Autre' })] }, env, ctx);
    expect(farm.body.rejected[0]?.code).toBe('forbidden');
  });

  it('an owner of two farms sees and changes only the farm of the address', async () => {
    const a = await admin();
    const one = await farmTeam(a);
    const two = await farmTeam(a);
    const owner = await person(a, { farm_id: one.farm_id, role: 'owner' });
    await env.DB.prepare(
      "INSERT INTO farm_members (id, user_id, farm_id, role, created_at, updated_at, seq) VALUES (?, ?, ?, 'owner', 0, 0, (SELECT value FROM counters WHERE name = 'seq'))"
    ).bind(uuid(), owner.user.id, two.farm_id).run();
    expect(farmsIn(await pull(await ctxOn(owner, null)))).toEqual(new Set([one.farm_id, two.farm_id]));
    const ctx = await ctxOn(owner, two.farm_id);
    expect(farmsIn(await pull(ctx))).toEqual(new Set([two.farm_id]));
    expect(ctx.roleOn(one.farm_id)).toBe(null);
    const res = await handlePush({ mutations: [newWorker(one.farm_id), newWorker(two.farm_id)] }, env, ctx);
    expect(res.body.applied.length).toBe(1);
    expect(res.body.rejected.map((r) => r.code)).toEqual(['forbidden']);
  });

  it('the address of the request decides, other addresses keep every farm', async () => {
    const a = await admin();
    const one = await farmTeam(a);
    const e = { ...env, FARM_HOSTS: { 'one.farm.test': one.farm_id } };
    const req = (host) => new Request(`https://${host}/api/sync/pull`, { headers: { authorization: `Bearer ${a.token}` } });
    expect((await authenticate(req('one.farm.test'), e)).ctx.onlyFarm).toBe(one.farm_id);
    expect((await authenticate(req('farm.test'), e)).ctx.onlyFarm).toBe(null);
  });

  it('on a farm’s address, an admin lists and manages only that farm’s people', async () => {
    const a = await admin();
    const one = await farmTeam(a);
    const two = await farmTeam(a);
    const ctx = await ctxOn(a, one.farm_id);
    const people = async (c) => (await (await adminRoutes(new Request('https://x.test/api/people'), env, c, '/api/people', 'GET')).json()).people;
    const here = await people(ctx);
    const ids = new Set(here.map((p) => p.id));
    expect(ids.has(one.owner.id) && ids.has(one.manager.id) && ids.has(a.user.id)).toBe(true);
    expect(ids.has(two.owner.id) || ids.has(two.manager.id)).toBe(false);
    expect(here.flatMap((p) => p.farms).every((m) => m.farm_id === one.farm_id)).toBe(true);
    const all = new Set((await people(await ctxOn(a, null))).map((p) => p.id));
    expect(all.has(two.manager.id)).toBe(true);
    const rename = (c, who) =>
      adminRoutes(new Request('https://x.test', { method: 'PATCH', body: JSON.stringify({ name: 'Nouveau nom' }) }), env, c, `/api/people/${who.id}`, 'PATCH');
    expect((await rename(ctx, two.manager)).status).toBe(403);
    expect((await rename(ctx, one.manager)).status).toBe(200);
    const give = await adminRoutes(new Request('https://x.test', { method: 'PUT', body: JSON.stringify({ role: 'viewer' }) }), env, ctx, `/api/people/${one.manager.id}/farms/${two.farm_id}`, 'PUT');
    expect(give.status).toBe(403);
  });
});
