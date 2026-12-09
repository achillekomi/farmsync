// Legal notice, privacy and terms (09/12/2026): who publishes the app is read by anyone,
// even before signing in, and changed by an admin only.
import { describe, it, expect } from 'vitest';
import { admin, call, farmTeam } from './helpers.js';
import { LEGAL_DEFAULTS, LEGAL_FIELDS } from '../../shared/legal.js';

describe('legal facts', () => {
  it('are open to anyone, with the defaults until an admin saves them', async () => {
    const r = await call('GET', '/api/legal');
    expect(r.status).toBe(200);
    for (const k of Object.keys(LEGAL_FIELDS)) expect(typeof r.body[k]).toBe('string');
    if (!r.body.updated_at) expect(r.body.publisher_name).toBe(LEGAL_DEFAULTS.publisher_name);
  });

  it('only an admin changes them; owners, managers and strangers cannot', async () => {
    const a = await admin();
    const { owner, manager } = await farmTeam(a);
    const body = { ...LEGAL_DEFAULTS, capital: '1 000 000 F CFA' };
    for (const who of [owner, manager]) expect((await call('PUT', '/api/legal', { token: who.token, body })).status).toBe(403);
    expect((await call('PUT', '/api/legal', { body })).status).toBe(401);

    const ok = await call('PUT', '/api/legal', { token: a.token, body: { ...body, director: '  Komi   A. ', contact_email: 'INFO@Example.org' } });
    expect(ok.status).toBe(200);
    expect(ok.body.capital).toBe('1 000 000 F CFA');
    expect(ok.body.director).toBe('Komi A.');
    expect(ok.body.contact_email).toBe('info@example.org');
    const read = await call('GET', '/api/legal');
    expect(read.body.capital).toBe('1 000 000 F CFA');
    expect(read.body.updated_at).toBeGreaterThan(0);

    // A field left empty stays empty (it is not replaced by the default).
    const cleared = await call('PUT', '/api/legal', { token: a.token, body: { ...body, nif: '' } });
    expect(cleared.body.nif).toBe('');
  });

  it('checks what an admin sends', async () => {
    const a = await admin();
    const put = (body) => call('PUT', '/api/legal', { token: a.token, body });
    expect((await put({ ...LEGAL_DEFAULTS, publisher_name: ' ' })).body.code).toBe('name_required');
    expect((await put({ ...LEGAL_DEFAULTS, contact_email: 'pas un e-mail' })).body.code).toBe('bad_email');
    expect((await put({ ...LEGAL_DEFAULTS, rccm: 'x'.repeat(61) })).body.code).toBe('invalid');
    expect((await put({ ...LEGAL_DEFAULTS, nif: 12 })).body.code).toBe('invalid');
  });
});
