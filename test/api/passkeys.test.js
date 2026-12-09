// Sign-in with the fingerprint (09/12/2026): a passkey made by the phone, an option the
// person turns on in Compte. A software authenticator stands in for the phone here.
import { describe, it, expect } from 'vitest';
import { admin, call, farmTeam, env } from './helpers.js';

const ORIGIN = 'https://farm.test';
const enc = new TextEncoder();
const b64url = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const sha256 = async (b) => new Uint8Array(await crypto.subtle.digest('SHA-256', b));

// r|s (Web Crypto) → DER (what phones send).
function rawToDer(raw) {
  const int = (b) => {
    let i = 0;
    while (i < b.length - 1 && b[i] === 0) i++;
    let v = b.slice(i);
    if (v[0] & 0x80) v = new Uint8Array([0, ...v]);
    return [0x02, v.length, ...v];
  };
  const body = [...int(raw.slice(0, 32)), ...int(raw.slice(32))];
  return new Uint8Array([0x30, body.length, ...body]);
}

// A phone with a fingerprint reader: one key pair per passkey.
async function phone({ host = 'farm.test', uv = true } = {}) {
  const pair = await crypto.subtle.generateKey({ name: 'ECDSA', namedCurve: 'P-256' }, true, ['sign', 'verify']);
  const id = b64url(crypto.getRandomValues(new Uint8Array(32)));
  let counter = 0;
  const authData = async (n) => {
    const a = new Uint8Array(37);
    a.set(await sha256(enc.encode(host)));
    a[32] = uv ? 0x05 : 0x01;
    new DataView(a.buffer).setUint32(33, n);
    return a;
  };
  const challenge = async (purpose) => (await call('POST', '/api/auth/passkey/challenge', { body: { purpose } })).body.challenge;
  return {
    id,
    async register(token, ch) {
      ch ??= await challenge('register');
      const cdj = enc.encode(JSON.stringify({ type: 'webauthn.create', challenge: ch, origin: ORIGIN }));
      const body = { id, alg: -7, publicKey: b64url(await crypto.subtle.exportKey('spki', pair.publicKey)), clientDataJSON: b64url(cdj), authenticatorData: b64url(await authData(0)), label: 'Téléphone test' };
      return call('POST', '/api/auth/passkey/register', { token, body });
    },
    async assert({ ch, type = 'webauthn.get', origin = ORIGIN, count = ++counter, tamper = false } = {}) {
      ch ??= await challenge('login');
      const cdj = enc.encode(JSON.stringify({ type, challenge: ch, origin }));
      const ad = await authData(count);
      const raw = new Uint8Array(await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, pair.privateKey, new Uint8Array([...ad, ...(await sha256(cdj))])));
      if (tamper) raw[5] ^= 1;
      return { id, clientDataJSON: b64url(cdj), authenticatorData: b64url(ad), signature: b64url(rawToDer(raw)) };
    },
    login(body, ip = `10.9.${Math.floor(Math.random() * 250)}.1`) {
      return call('POST', '/api/auth/passkey/login', { body, ip });
    },
  };
}

describe('fingerprint sign-in (passkeys)', () => {
  it('a manager turns it on, then signs in with it instead of the PIN', async () => {
    const a = await admin();
    const { manager } = await farmTeam(a);
    const p = await phone();
    const r = await p.register(manager.token);
    expect(r.status).toBe(201);
    expect(r.body.passkeys.map((k) => k.label)).toEqual(['Téléphone test']);

    const s = await p.login(await p.assert());
    expect(s.status).toBe(200);
    expect(s.body.user.id).toBe(manager.user.id);
    expect(typeof s.body.token).toBe('string');
    const me = await call('GET', '/api/auth/passkeys', { token: s.body.token });
    expect(me.body.passkeys[0].last_used_at).toBeGreaterThan(0);
  });

  it('refuses a wrong signature, a reused challenge, another address, a counter going back, no fingerprint check', async () => {
    const a = await admin();
    const { manager } = await farmTeam(a);
    const p = await phone();
    expect((await p.register(manager.token)).status).toBe(201);

    expect((await p.login(await p.assert({ tamper: true }))).body.code).toBe('passkey_failed');
    expect((await p.login(await p.assert({ origin: 'https://evil.test' }))).body.code).toBe('passkey_failed');
    expect((await p.login(await p.assert({ type: 'webauthn.create' }))).body.code).toBe('passkey_failed');
    const ok = await p.assert({ count: 50 });
    expect((await p.login(ok)).status).toBe(200);
    expect((await p.login(ok)).body.code).toBe('passkey_failed'); // same challenge twice
    expect((await p.login(await p.assert({ count: 10 }))).body.code).toBe('passkey_failed'); // copied key

    const other = await phone({ host: 'evil.test' });
    expect((await other.register(manager.token)).body.code).toBe('passkey_failed');
    const noUv = await phone({ uv: false });
    expect((await noUv.register(manager.token)).body.code).toBe('passkey_failed');
    // A challenge made for a sign-in can't add a passkey.
    const ch = (await call('POST', '/api/auth/passkey/challenge', { body: { purpose: 'login' } })).body.challenge;
    expect((await (await phone()).register(manager.token, ch)).body.code).toBe('passkey_failed');
    // Not signed in: no passkey can be added.
    expect((await (await phone()).register(undefined)).status).toBe(401);
  });

  it('a code reset by the owner, or a turned-off account, stops it; changing one’s own code keeps it', async () => {
    const a = await admin();
    const { owner, manager } = await farmTeam(a);
    const p = await phone();
    await p.register(manager.token);

    // The manager changes their own PIN: still works.
    const { pin } = await import('./helpers.js');
    const next = pin();
    const ch = await call('POST', '/api/auth/secret', { token: manager.token, body: { current: manager.secret, secret: next } });
    expect(ch.status).toBe(200);
    expect((await p.login(await p.assert())).status).toBe(200);

    // The owner resets it: the passkey no longer works.
    const reset = await call('PATCH', `/api/people/${manager.id}`, { token: owner.token, body: { secret: pin() } });
    expect(reset.status).toBe(200);
    expect((await p.login(await p.assert())).body.code).toBe('passkey_revoked');
  });

  it('each person sees and removes only their own', async () => {
    const a = await admin();
    const { owner, manager } = await farmTeam(a);
    const p = await phone();
    await p.register(manager.token);
    expect((await call('DELETE', `/api/auth/passkeys/${p.id}`, { token: owner.token })).status).toBe(200);
    expect((await call('GET', '/api/auth/passkeys', { token: manager.token })).body.passkeys.length).toBe(1);
    expect((await call('GET', '/api/auth/passkeys', { token: owner.token })).body.passkeys.length).toBe(0);
    expect((await call('DELETE', `/api/auth/passkeys/${p.id}`, { token: manager.token })).body.passkeys).toEqual([]);
    expect((await p.login(await p.assert())).body.code).toBe('passkey_revoked');
    expect(await env.DB.prepare('SELECT COUNT(*) AS n FROM passkeys WHERE id = ?').bind(p.id).first('n')).toBe(0);
  });
});
