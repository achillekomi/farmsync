// People management. Online only, because secrets are hashed on the server.
//
// Admins manage everyone on every farm (on a farm's own address, only that farm's
// people). Owners manage the people of the farms they
// own: they can't create admins, can't give access to a farm they don't own, and
// can only change someone whose every farm is one of theirs (so an owner never
// resets the PIN of a person who also works for another owner).

import { json, fail, readJson, bumpSeq, CUR_SEQ, selectIn } from './http.js';
import { hashSecret, insertUser } from './auth.js';
import { normalizeEmail, normalizePhone, secretError, secretCode, isId } from '../shared/validate.js';
import { FARM_ROLES } from '../shared/tables.js';

const ownedFarms = (ctx) => [...ctx.roles].filter(([, r]) => r === 'owner').map(([f]) => f);
const canManageFarm = (ctx, farmId) => ['admin', 'owner'].includes(ctx.roleOn(farmId));

function person(u, memberships) {
  return {
    id: u.id,
    name: u.name,
    photo: u.photo || null,
    email: u.email,
    phone: u.phone,
    secret_kind: u.secret_kind,
    is_admin: u.is_admin,
    active: u.active,
    lang: u.lang,
    farms: memberships.filter((m) => m.user_id === u.id).map((m) => ({ farm_id: m.farm_id, role: m.role })),
  };
}

async function liveFarm(env, id) {
  return isId(id) ? env.DB.prepare('SELECT id FROM farms WHERE id = ? AND deleted = 0 AND is_template = 0').bind(id).first() : null;
}

// May this person change the target's account (name, secret, access on/off)?
// On a farm's own address (ctx.onlyFarm), an admin only manages the people of that farm.
async function manageable(env, ctx, target) {
  if (ctx.isAdmin && (!ctx.onlyFarm || target.is_admin)) return true;
  if (ctx.isAdmin) return !!(await env.DB.prepare('SELECT 1 FROM farm_members WHERE user_id = ? AND farm_id = ? AND deleted = 0').bind(target.id, ctx.onlyFarm).first());
  if (target.is_admin) return false;
  const { results } = await env.DB.prepare('SELECT farm_id FROM farm_members WHERE user_id = ? AND deleted = 0').bind(target.id).all();
  return results.length > 0 && results.every((m) => ctx.roles.get(m.farm_id) === 'owner');
}

// Adds or changes one membership, or removes it (role = null). Bumps the person's
// seq too, so every phone of the farm receives their name with the membership.
async function setMembership(env, ctx, userId, farmId, role) {
  const now = Date.now();
  const existing = await env.DB.prepare('SELECT * FROM farm_members WHERE user_id = ? AND farm_id = ?').bind(userId, farmId).first();
  const stmts = [bumpSeq(env.DB)];
  if (role === null) {
    if (!existing || existing.deleted) return;
    stmts.push(
      env.DB.prepare(`UPDATE farm_members SET deleted = 1, updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(ctx.user.id, now, existing.id)
    );
  } else if (existing) {
    stmts.push(
      env.DB.prepare(`UPDATE farm_members SET role = ?, deleted = 0, updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(
        role,
        ctx.user.id,
        now,
        existing.id
      )
    );
  } else {
    stmts.push(
      env.DB.prepare(
        `INSERT INTO farm_members (id, user_id, farm_id, role, created_by, created_at, updated_by, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ${CUR_SEQ})`
      ).bind(crypto.randomUUID(), userId, farmId, role, ctx.user.id, now, ctx.user.id, now)
    );
  }
  stmts.push(bumpSeq(env.DB), env.DB.prepare(`UPDATE users SET updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(now, userId));
  await env.DB.batch(stmts);
}

export async function adminRoutes(req, env, ctx, path, method) {
  if (!path.startsWith('/api/people')) return null;
  if (!ctx.isAdmin && !ownedFarms(ctx).length) return fail(403, 'forbidden', 'Only farm owners and admins manage people');

  // List the people this person can see and manage.
  if (path === '/api/people' && method === 'GET') {
    let users;
    let memberships;
    if (ctx.isAdmin && !ctx.onlyFarm) {
      users = (await env.DB.prepare('SELECT * FROM users ORDER BY name').all()).results;
      memberships = (await env.DB.prepare('SELECT user_id, farm_id, role FROM farm_members WHERE deleted = 0').all()).results;
    } else if (ctx.isAdmin) {
      // A farm's own address: the people of that farm, and the admins.
      memberships = (await env.DB.prepare('SELECT user_id, farm_id, role FROM farm_members WHERE deleted = 0 AND farm_id = ?').bind(ctx.onlyFarm).all()).results;
      const ids = new Set(memberships.map((m) => m.user_id));
      users = (await env.DB.prepare('SELECT * FROM users ORDER BY name').all()).results.filter((u) => u.is_admin || ids.has(u.id));
    } else {
      const farms = ownedFarms(ctx);
      memberships = await selectIn(env.DB, 'SELECT user_id, farm_id, role FROM farm_members WHERE deleted = 0 AND farm_id IN (?)', farms);
      users = await selectIn(env.DB, 'SELECT * FROM users WHERE id IN (?)', new Set(memberships.map((m) => m.user_id)));
      users.sort((a, b) => a.name.localeCompare(b.name));
    }
    return json({ people: users.map((u) => person(u, memberships)) });
  }

  // Create a person, with their first farm and role (except platform admins).
  if (path === '/api/people' && method === 'POST') {
    const b = await readJson(req);
    const isAdminNew = b.is_admin === true;
    if (isAdminNew && !ctx.isAdmin) return fail(403, 'forbidden', 'Only admins can create admins');
    if (!isAdminNew || b.farm_id !== undefined) {
      if (!FARM_ROLES.includes(b.role)) return fail(400, 'bad_role', 'Choose a role: owner, manager or viewer');
      if (!(await liveFarm(env, b.farm_id))) return fail(400, 'no_farm', 'Choose a farm');
      if (!canManageFarm(ctx, b.farm_id)) return fail(403, 'not_your_farm', 'You can only give access to your own farms');
    }
    const res = await insertUser(env, { ...b, is_admin: isAdminNew ? 1 : 0 }, ctx.user.id);
    if (res.error) return fail(res.status || 400, res.code, res.error);
    if (b.farm_id !== undefined) await setMembership(env, ctx, res.id, b.farm_id, b.role);
    return json({ id: res.id }, 201);
  }

  const one = path.match(/^\/api\/people\/([A-Za-z0-9-]{8,64})$/);
  const farm = path.match(/^\/api\/people\/([A-Za-z0-9-]{8,64})\/farms\/([A-Za-z0-9-]{8,64})$/);
  const targetId = (one || farm)?.[1];
  if (!targetId) return fail(404, 'not_found', 'Not found');
  const target = await env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(targetId).first();
  if (!target) return fail(404, 'not_found', 'Person not found');
  const self = target.id === ctx.user.id;

  // Change name, e-mail, phone, password or PIN, or turn access on or off.
  if (one && method === 'PATCH') {
    if (!(await manageable(env, ctx, target))) return fail(403, 'forbidden', 'You can’t change this person');
    const b = await readJson(req);
    const sets = [];
    const binds = [];
    let revoke = false; // bumping token_version signs this person out on every phone

    if ('active' in b) {
      if (typeof b.active !== 'boolean') return fail(400, 'bad_request', 'active must be true or false');
      if (self) return fail(400, 'self', 'You can’t turn off your own access');
      sets.push('active = ?'), binds.push(b.active ? 1 : 0);
      if (!b.active) revoke = true;
    }
    if ('name' in b) {
      if (typeof b.name !== 'string' || !b.name.trim() || b.name.length > 80) return fail(400, 'bad_name', 'Name must be 1 to 80 characters');
      sets.push('name = ?'), binds.push(b.name.trim());
    }
    let email = target.email;
    let phone = target.phone;
    if ('email' in b) {
      email = b.email ? normalizeEmail(b.email) : null;
      if (b.email && !email) return fail(400, 'bad_email', 'Enter a valid e-mail address');
      sets.push('email = ?'), binds.push(email);
    }
    if ('phone' in b) {
      phone = b.phone ? normalizePhone(b.phone) : null;
      if (b.phone && !phone) return fail(400, 'bad_phone', 'Enter a valid phone number');
      sets.push('phone = ?'), binds.push(phone);
    }
    if (!email && !phone) return fail(400, 'need_identifier', 'Keep an e-mail address or a phone number');
    if ('email' in b || 'phone' in b) {
      const dup = await env.DB.prepare('SELECT id FROM users WHERE id != ? AND (email = ? OR phone = ?)').bind(target.id, email, phone).first();
      if (dup) return fail(409, 'duplicate', 'Someone already uses this e-mail address or phone number');
    }
    if ('secret' in b) {
      if (self) return fail(400, 'self', 'Change your own password from your account');
      const kind = b.secret_kind ?? target.secret_kind;
      if (kind === 'pin') {
        const roles = (await env.DB.prepare("SELECT 1 FROM farm_members WHERE user_id = ? AND deleted = 0 AND role = 'owner'").bind(target.id).first());
        if (target.is_admin || roles) return fail(400, 'password_required', 'Owners and admins sign in with a password');
      }
      const err = secretError(kind, b.secret);
      if (err) return fail(400, secretCode(err), err);
      const { hash, salt } = await hashSecret(b.secret);
      sets.push('secret_kind = ?', 'secret_hash = ?', 'secret_salt = ?'), binds.push(kind, hash, salt);
      revoke = true;
    }
    if (!sets.length) return fail(400, 'nothing', 'Nothing to change');
    if (revoke) sets.push('token_version = token_version + 1');
    await env.DB.batch([
      bumpSeq(env.DB),
      env.DB.prepare(`UPDATE users SET ${sets.join(', ')}, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(...binds, Date.now(), target.id),
    ]);
    return json({ ok: true });
  }

  // Give access to a farm, or change the role on it.
  if (farm && method === 'PUT') {
    const farmId = farm[2];
    if (!canManageFarm(ctx, farmId)) return fail(403, 'not_your_farm', 'You can only give access to your own farms');
    if (!(await liveFarm(env, farmId))) return fail(404, 'no_farm', 'Farm not found');
    if (self && !ctx.isAdmin) return fail(400, 'self', 'Ask another owner or an admin to change your own access');
    if (!(await manageable(env, ctx, target)) && !ctx.isAdmin) return fail(403, 'forbidden', 'Ask an admin to add this person to your farm');
    const b = await readJson(req);
    if (!FARM_ROLES.includes(b.role)) return fail(400, 'bad_role', 'Choose a role: owner, manager or viewer');
    if (b.role === 'owner' && target.secret_kind === 'pin') return fail(400, 'password_required', 'Give this person a password before making them an owner');
    await setMembership(env, ctx, target.id, farmId, b.role);
    return json({ ok: true });
  }

  // Remove access to a farm. Their phones drop that farm's data at the next sync.
  if (farm && method === 'DELETE') {
    const farmId = farm[2];
    if (!canManageFarm(ctx, farmId)) return fail(403, 'not_your_farm', 'You can only change access to your own farms');
    if (self && !ctx.isAdmin) return fail(400, 'self', 'Ask another owner or an admin to change your own access');
    await setMembership(env, ctx, target.id, farmId, null);
    return json({ ok: true });
  }

  return fail(404, 'not_found', 'Not found');
}
