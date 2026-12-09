// Counting the people on a photo of the group, for the owner's control of the day
// labourers' presence. The manager photographs the workers at the daily roll call (and
// on a task's days); once the photo reaches R2, a vision model of Workers AI counts the
// people on it. The phone compares that number with the workers marked present
// (shared/worktasks.js staffChecks). Managers never receive the count.
//
// A count is a reason to look at the photo, never a proof on its own: a worker hidden
// behind another or out of the frame is not counted.
//
// Photos are counted right after their upload (in the background) and, if that failed,
// again by the scheduled job of the scale readings (src/index.js), at most MAX_TRIES times.

import { bumpSeq, CUR_SEQ } from './http.js';
import { SCALE_MODEL } from './scale.js';
import { SCALE_MAX_TRIES as MAX_TRIES } from '../shared/livestock.js';

// The records whose group photos are counted.
export const GROUP_PARENTS = ['roll_calls', 'work_tasks'];
const PER_RUN = 20;
const RETRY_DAYS = 14;

const PROMPT =
  'Count the people visible in this photo (workers in a field or on a farm). ' +
  'Answer with the number only (for example: 7). If you cannot tell, answer only: NONE.';

// The model's answer as { status: 'ok', n } or { status: 'unreadable' }.
export function parseCount(text) {
  const s = String(text ?? '').trim();
  if (!s || /\bNONE\b/i.test(s)) return { status: 'unreadable' };
  const m = s.match(/\d+/);
  if (!m) return { status: 'unreadable' };
  const n = Number(m[0]);
  if (!(n >= 0) || n > 200) return { status: 'unreadable' };
  return { status: 'ok', n };
}

async function ask(env, bytes) {
  const input = { prompt: PROMPT, image: [...bytes], max_tokens: 10, temperature: 0 };
  try {
    return await env.AI.run(SCALE_MODEL, input);
  } catch (err) {
    if (!/agree/i.test(String(err?.message))) throw err;
    await env.AI.run(SCALE_MODEL, { prompt: 'agree' });
    return env.AI.run(SCALE_MODEL, input);
  }
}

// Counts the people on one photo row of attachments and saves the result. Never throws.
export async function countGroupPhoto(env, att) {
  let result;
  try {
    // End-to-end tests only (wrangler dev has no model): the answer to pretend.
    if (env.PEOPLE_TEST_ANSWER) result = parseCount(env.PEOPLE_TEST_ANSWER);
    else {
      if (!env.AI) throw new Error('Workers AI binding (AI) is not configured');
      const obj = await env.FILES.get(`att/${att.id}`);
      if (!obj) throw new Error('photo not in R2');
      const out = await ask(env, new Uint8Array(await obj.arrayBuffer()));
      result = parseCount(out?.response ?? out?.description ?? out);
    }
  } catch (err) {
    console.error('people count failed', att.id, err?.message || err);
    result = { status: 'failed' };
  }
  await env.DB.batch([
    bumpSeq(env.DB),
    env.DB.prepare(
      `UPDATE attachments SET read_status = ?, read_people = ?, read_at = ?, read_tries = read_tries + 1, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`
    ).bind(result.status, result.status === 'ok' ? result.n : null, Date.now(), Date.now(), att.id),
  ]);
  return result;
}

export const isGroupPhoto = (att) => att.kind === 'group' && GROUP_PARENTS.includes(att.parent_table) && /^image\//.test(att.mime);

// The group photos still to count (never counted, or failed less than MAX_TRIES times).
export async function countPendingGroupPhotos(env, now = Date.now()) {
  const { results } = await env.DB.prepare(
    `SELECT * FROM attachments
     WHERE kind = 'group' AND parent_table IN ('roll_calls', 'work_tasks') AND uploaded = 1 AND deleted = 0
       AND (read_status IS NULL OR (read_status = 'failed' AND read_tries < ?))
       AND created_at > ?
     ORDER BY created_at LIMIT ?`
  )
    .bind(MAX_TRIES, now - RETRY_DAYS * 86400000, PER_RUN)
    .all();
  const done = [];
  for (const att of results) done.push({ id: att.id, ...(await countGroupPhoto(env, att)) });
  return done;
}
