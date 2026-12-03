// Reading the weight on a photo of the scale, for the owner's control of the manager's
// weighings. The manager photographs each animal on the scale (the phone requires it);
// once the photo reaches R2, a vision model of Workers AI (free allocation: 10,000
// neurons a day, a photo costs a few dozen) reads the number on the display. The phone
// compares it with the weight the manager typed (shared/livestock.js scaleChecks).
//
// Works with a digital display; a needle scale is usually "unreadable" and the owner
// looks at the photo himself. A reading is a reason to look at the photo, never a
// proof on its own.
//
// Photos are read right after their upload (in the background) and, if that failed,
// again by the scheduled job (src/index.js), at most MAX_TRIES times.

import { bumpSeq, CUR_SEQ } from './http.js';
import { SCALE_MAX_TRIES as MAX_TRIES } from '../shared/livestock.js';

// The schedule that retries readings; must match the second one in wrangler.toml.
export const SCALE_CRON = '20 */4 * * *';

export const SCALE_MODEL = '@cf/meta/llama-3.2-11b-vision-instruct';
// Photos read per scheduled run (each waits a few seconds for the model).
const PER_RUN = 20;
// Only photos of the last weeks are worth retrying.
const RETRY_DAYS = 14;

const PROMPT =
  'This photo shows an animal being weighed on a scale. Read the weight shown on the scale. ' +
  'Answer with the number only, in kilograms, with a dot for decimals (for example: 12.4). ' +
  'If the scale shows grams, convert to kilograms. ' +
  'If the scale has a needle, or the number is not clearly visible, answer only: NONE.';

// The model's answer as { status: 'ok', kg } or { status: 'unreadable' }.
export function parseReading(text) {
  const s = String(text ?? '').trim();
  if (!s || /\bNONE\b/i.test(s)) return { status: 'unreadable' };
  const m = s.replace(/(\d),(\d)/g, '$1.$2').match(/-?\d+(?:\.\d+)?/);
  if (!m) return { status: 'unreadable' };
  let kg = Number(m[0]);
  // "1250 g" → 1.25 kg, when the model kept the grams despite the prompt.
  if (/\d\s*g\b/i.test(s) && !/kg/i.test(s)) kg /= 1000;
  if (!(kg > 0) || kg > 2000) return { status: 'unreadable' };
  return { status: 'ok', kg: Math.round(kg * 1000) / 1000 };
}

// One model call. Meta's licence must be accepted once per account: the model answers
// with an error asking for "agree", which is sent, then the call is made again.
async function ask(env, bytes) {
  const input = { prompt: PROMPT, image: [...bytes], max_tokens: 20, temperature: 0 };
  try {
    return await env.AI.run(SCALE_MODEL, input);
  } catch (err) {
    if (!/agree/i.test(String(err?.message))) throw err;
    await env.AI.run(SCALE_MODEL, { prompt: 'agree' });
    return env.AI.run(SCALE_MODEL, input);
  }
}

// Reads one photo row of attachments and saves the result. Never throws.
export async function readScalePhoto(env, att) {
  let result;
  try {
    // End-to-end tests only (wrangler dev has no model): the answer to pretend.
    if (env.SCALE_TEST_ANSWER) result = parseReading(env.SCALE_TEST_ANSWER);
    else {
      if (!env.AI) throw new Error('Workers AI binding (AI) is not configured');
      const obj = await env.FILES.get(`att/${att.id}`);
      if (!obj) throw new Error('photo not in R2');
      const out = await ask(env, new Uint8Array(await obj.arrayBuffer()));
      result = parseReading(out?.response ?? out?.description ?? out);
    }
  } catch (err) {
    console.error('scale reading failed', att.id, err?.message || err);
    result = { status: 'failed' };
  }
  await env.DB.batch([
    bumpSeq(env.DB),
    env.DB.prepare(
      `UPDATE attachments SET read_status = ?, read_kg = ?, read_at = ?, read_tries = read_tries + 1, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`
    ).bind(result.status, result.status === 'ok' ? result.kg : null, Date.now(), Date.now(), att.id),
  ]);
  return result;
}

// Is this photo one to read? A photo of the scale on a weighing.
export async function isWeighingPhoto(env, att) {
  if (att.kind !== 'scale' || att.parent_table !== 'livestock_events' || !/^image\//.test(att.mime)) return false;
  const e = await env.DB.prepare('SELECT type FROM livestock_events WHERE id = ? AND deleted = 0').bind(att.parent_id).first();
  return e?.type === 'weighing';
}

// The photos still to read (never read, or failed less than MAX_TRIES times).
export async function readPendingScalePhotos(env, now = Date.now()) {
  const { results } = await env.DB.prepare(
    `SELECT a.* FROM attachments a JOIN livestock_events e ON e.id = a.parent_id
     WHERE a.kind = 'scale' AND a.parent_table = 'livestock_events' AND a.uploaded = 1 AND a.deleted = 0
       AND e.type = 'weighing' AND e.deleted = 0
       AND (a.read_status IS NULL OR (a.read_status = 'failed' AND a.read_tries < ?))
       AND a.created_at > ?
     ORDER BY a.created_at LIMIT ?`
  )
    .bind(MAX_TRIES, now - RETRY_DAYS * 86400000, PER_RUN)
    .all();
  const done = [];
  for (const att of results) done.push({ id: att.id, ...(await readScalePhoto(env, att)) });
  return done;
}
