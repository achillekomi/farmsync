// « Mon profil » (09/12/2026): each person sets their photo and name; the people of
// their farms receive them with the names, never phone numbers or e-mails.
import { describe, it, expect } from 'vitest';
import { admin, call, farmTeam, pullAll, ofTable } from './helpers.js';

const PHOTO = `data:image/jpeg;base64,${btoa('x'.repeat(300))}`;

describe('profile', () => {
  it('a manager sets their photo and name; the owner receives them', async () => {
    const a = await admin();
    const { owner, manager } = await farmTeam(a);
    const r = await call('PATCH', '/api/auth/me', { token: manager.token, body: { name: 'Kossi Amegah', photo: PHOTO } });
    expect(r.status).toBe(200);
    expect(r.body.user.photo).toBe(PHOTO);
    expect(r.body.user.name).toBe('Kossi Amegah');
    const users = ofTable((await pullAll(owner)).rows, 'users');
    const seen = users.find((u) => u.id === manager.user.id);
    expect(seen.photo).toBe(PHOTO);
    expect(seen.phone).toBeUndefined();
    const people = await call('GET', '/api/people', { token: owner.token });
    expect(people.body.people.find((p) => p.id === manager.user.id).photo).toBe(PHOTO);
    // Removed.
    expect((await call('PATCH', '/api/auth/me', { token: manager.token, body: { photo: null } })).body.user.photo).toBe(null);
  });

  it('refuses anything but a small JPEG', async () => {
    const a = await admin();
    const { manager } = await farmTeam(a);
    for (const photo of ['data:image/png;base64,AAAA', 'javascript:alert(1)', `data:image/jpeg;base64,${'A'.repeat(50000)}`, 'data:image/jpeg;base64,"><script>', 12])
      expect((await call('PATCH', '/api/auth/me', { token: manager.token, body: { photo } })).body.code).toBe('bad_photo');
  });
});
