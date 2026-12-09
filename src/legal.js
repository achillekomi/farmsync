// Who publishes the app, for the legal notice, the privacy policy and the terms of use
// (public/js/views/legal.js). The texts themselves ship with the app (i18n-legal.js) so
// they open offline; only these facts are set here, by an admin.
//
// GET /api/legal is open (the sign-in screen shows the pages to people without an
// account); PUT /api/legal is for admins only.

import { json, fail, readJson } from './http.js';
import { normalizeEmail } from '../shared/validate.js';
import { LEGAL_FIELDS, legalFacts } from '../shared/legal.js';

async function readLegal(env) {
  const row = await env.DB.prepare("SELECT value, updated_at FROM app_settings WHERE key = 'legal'").first();
  let value = null;
  try {
    value = row ? JSON.parse(row.value) : null;
  } catch {}
  return { ...legalFacts(value), updated_at: row?.updated_at || 0 };
}

// Open: no sign-in needed.
export async function legalOpenRoutes(req, env, path, method) {
  if (path === '/api/legal' && method === 'GET') return json(await readLegal(env));
  return null;
}

export async function legalRoutes(req, env, ctx, path, method) {
  if (path !== '/api/legal' || method !== 'PUT') return null;
  if (!ctx.isAdmin) return fail(403, 'forbidden', 'Only an admin changes who publishes the app');
  const b = await readJson(req);
  if (!b || typeof b !== 'object') return fail(400, 'invalid', 'Expected an object');
  const next = {};
  for (const [k, max] of Object.entries(LEGAL_FIELDS)) {
    const v = b[k] == null ? '' : b[k];
    if (typeof v !== 'string') return fail(400, 'invalid', `${k} must be text`, { field: k });
    const s = v.trim().replace(/\s+/g, ' ');
    if (s.length > max) return fail(400, 'invalid', `${k} is too long`, { field: k, max });
    next[k] = s;
  }
  if (next.contact_email) {
    const email = normalizeEmail(next.contact_email);
    if (!email) return fail(400, 'bad_email', 'E-mail address is not valid', { field: 'contact_email' });
    next.contact_email = email;
  }
  if (!next.publisher_name) return fail(400, 'name_required', 'The publisher is required', { field: 'publisher_name' });
  const now = Date.now();
  await env.DB.prepare(
    "INSERT INTO app_settings (key, value, updated_by, updated_at) VALUES ('legal', ?, ?, ?) ON CONFLICT (key) DO UPDATE SET value = excluded.value, updated_by = excluded.updated_by, updated_at = excluded.updated_at"
  )
    .bind(JSON.stringify(next), ctx.user.id, now)
    .run();
  return json(await readLegal(env));
}
