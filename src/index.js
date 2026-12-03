// Worker entry: routes /api/*, serves the PWA files for everything else, and runs
// the scheduled jobs.

import { fail, HttpError } from './http.js';
import { authenticate, authRoutes, selfRoutes } from './auth.js';
import { adminRoutes } from './admin.js';
import { sundayJobs, reportRoutes } from './cron.js';
import { handlePush, handlePull } from './sync.js';
import { fileRoutes } from './files.js';
import { json, readJson } from './http.js';
import { brandedAsset } from './brand.js';

async function api(req, env, url) {
  const path = url.pathname;
  const method = req.method;
  if (!env.AUTH_SECRET) return fail(500, 'server_config', 'AUTH_SECRET is not configured on the server');

  const open = await authRoutes(req, env, path, method);
  if (open) return open;

  const auth = await authenticate(req, env);
  if (auth.error) return auth.error;
  const { ctx } = auth;

  if (path === '/api/sync/push' && method === 'POST') {
    const res = await handlePush(await readJson(req), env, ctx);
    return json(res.body, res.status);
  }
  if (path === '/api/sync/pull' && method === 'GET') return json(await handlePull(url, env, ctx));

  for (const routes of [fileRoutes, selfRoutes, adminRoutes, reportRoutes]) {
    const res = await routes(req, env, ctx, path, method);
    if (res) return res;
  }
  return fail(404, 'not_found', 'Not found');
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    // Never over plain http (passwords and PINs would cross the network readable):
    // send the person to the https address. Cloudflare's edge says which scheme the
    // phone used (x-forwarded-proto); local development (wrangler dev) has no such
    // header and stays on http.
    if (url.protocol === 'http:' && req.headers.get('x-forwarded-proto') === 'http') {
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 308);
    }
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(req, env, url);
      } catch (err) {
        if (err instanceof HttpError) return fail(err.status, err.code, err.message);
        console.error(err);
        return fail(500, 'server_error', 'Server error. Try again.');
      }
    }
    return brandedAsset(req, env, url);
  },

  async scheduled(controller, env, ctx) {
    ctx.waitUntil(sundayJobs(env, controller.scheduledTime));
  },
};
