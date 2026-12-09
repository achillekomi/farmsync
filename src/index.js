// Worker entry: routes /api/*, serves the PWA files for everything else, and runs
// the scheduled jobs.

import { fail, HttpError } from './http.js';
import { authenticate, authRoutes, selfRoutes } from './auth.js';
import { adminRoutes } from './admin.js';
import { sundayJobs, reportRoutes } from './cron.js';
import { accountsRoutes, monthlyAccountsJob } from './accounts.js';
import { handlePush, handlePull } from './sync.js';
import { fileRoutes } from './files.js';
import { json, readJson } from './http.js';
import { brandedAsset } from './brand.js';
import { legalOpenRoutes, legalRoutes } from './legal.js';
import { passkeyOpenRoutes, passkeyRoutes } from './passkeys.js';
import { readPendingScalePhotos, SCALE_CRON } from './scale.js';
import { updateForecasts, WEATHER_CRON } from './weather.js';

async function api(req, env, url, exec) {
  const path = url.pathname;
  const method = req.method;
  if (!env.AUTH_SECRET) return fail(500, 'server_config', 'AUTH_SECRET is not configured on the server');

  const open = (await authRoutes(req, env, path, method)) || (await legalOpenRoutes(req, env, path, method)) || (await passkeyOpenRoutes(req, env, path, method));
  if (open) return open;

  const auth = await authenticate(req, env);
  if (auth.error) return auth.error;
  const { ctx } = auth;
  // Work that may finish after the response (reading a photo of the scale).
  ctx.later = (promise) => (exec?.waitUntil ? exec.waitUntil(promise) : promise);

  if (path === '/api/sync/push' && method === 'POST') {
    const res = await handlePush(await readJson(req), env, ctx);
    return json(res.body, res.status);
  }
  if (path === '/api/sync/pull' && method === 'GET') return json(await handlePull(url, env, ctx));

  for (const routes of [fileRoutes, selfRoutes, adminRoutes, reportRoutes, accountsRoutes, legalRoutes, passkeyRoutes]) {
    const res = await routes(req, env, ctx, path, method);
    if (res) return res;
  }
  return fail(404, 'not_found', 'Not found');
}

export default {
  async fetch(req, env, exec) {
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
        return await api(req, env, url, exec);
      } catch (err) {
        if (err instanceof HttpError) return fail(err.status, err.code, err.message);
        console.error(err);
        return fail(500, 'server_error', 'Server error. Try again.');
      }
    }
    return brandedAsset(req, env, url);
  },

  async scheduled(controller, env, ctx) {
    // Every few hours: photos of the scale whose reading failed or never ran.
    // and the weather of farms whose position was set since the evening.
    if (controller.cron === SCALE_CRON)
      return ctx.waitUntil(Promise.all([readPendingScalePhotos(env, controller.scheduledTime), updateForecasts(env, controller.scheduledTime, { onlyMissing: true })]));
    // Every evening: tomorrow's weather at each farm (heavy rain, strong wind, heat);
    // on the 1st, last month's accounts to each farm's accountant.
    if (controller.cron === WEATHER_CRON) return ctx.waitUntil(Promise.all([updateForecasts(env, controller.scheduledTime), monthlyAccountsJob(env, controller.scheduledTime)]));
    ctx.waitUntil(sundayJobs(env, controller.scheduledTime));
  },
};
