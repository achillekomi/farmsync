// Small HTTP helpers shared by the route modules.
//
// Every error response is { error, code }: `error` is a short English sentence and
// `code` a stable key the phone translates (fr, ee, en). The phone shows `error`
// only when it has no translation for `code`.

// x-server-time lets the phone notice when its own clock (and so the date it puts on
// records) is wrong.
export const json = (body, status = 200, headers = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json',
      'cache-control': 'no-store',
      'x-content-type-options': 'nosniff',
      'x-server-time': String(Date.now()),
      ...headers,
    },
  });

export const fail = (status, code, error, extra = {}) => json({ error, code, ...extra }, status);

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

// Largest JSON body accepted, measured after decompression.
const MAX_BODY_BYTES = 8 * 1024 * 1024;

// Request bodies may be gzip-compressed by the phone to save mobile data
// (x-body-encoding: gzip). The body is read with a hard cap so a small compressed
// request can't expand into something huge.
export async function readJson(req) {
  if (!req.body) throw new HttpError(400, 'bad_request', 'Request body is missing');
  let body;
  try {
    const stream = req.headers.get('x-body-encoding') === 'gzip' ? req.body.pipeThrough(new DecompressionStream('gzip')) : req.body;
    const reader = stream.getReader();
    const chunks = [];
    let total = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      total += value.byteLength;
      if (total > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {});
        throw new HttpError(413, 'too_large', 'Request is too large');
      }
      chunks.push(value);
    }
    body = JSON.parse(await new Blob(chunks).text());
  } catch (e) {
    if (e instanceof HttpError) throw e;
    throw new HttpError(400, 'bad_request', 'Request body is not valid JSON');
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new HttpError(400, 'bad_request', 'Request body must be a JSON object');
  return body;
}

// Next value of the global change counter, as two statements for one DB.batch():
// bump it, then use CUR_SEQ inside the row's INSERT or UPDATE.
export const NEXT_SEQ = "UPDATE counters SET value = value + 1 WHERE name = 'seq'";
export const CUR_SEQ = "(SELECT value FROM counters WHERE name = 'seq')";
export const bumpSeq = (db) => db.prepare(NEXT_SEQ);

// D1 allows at most 100 bound parameters per statement: query IN (...) lists in chunks.
export async function selectIn(db, sql, ids, extraBinds = []) {
  const out = [];
  const list = [...ids];
  for (let i = 0; i < list.length; i += 90) {
    const chunk = list.slice(i, i + 90);
    const { results } = await db
      .prepare(sql.replace('(?)', `(${chunk.map(() => '?').join(',')})`))
      .bind(...chunk, ...extraBinds)
      .all();
    out.push(...results);
  }
  return out;
}

// Several IN (...) queries in one round trip: one DB.batch counts as a single query
// against D1's per-request limit (50 on the free plan), however many statements it holds.
// requests: [{ sql, ids, extraBinds }] → one result array per request.
export async function selectInMany(db, requests) {
  const stmts = [];
  const owner = [];
  requests.forEach(({ sql, ids, extraBinds = [] }, n) => {
    const list = [...ids];
    for (let i = 0; i < list.length; i += 90) {
      const chunk = list.slice(i, i + 90);
      stmts.push(db.prepare(sql.replace('(?)', `(${chunk.map(() => '?').join(',')})`)).bind(...chunk, ...extraBinds));
      owner.push(n);
    }
  });
  const out = requests.map(() => []);
  if (!stmts.length) return out;
  const res = await db.batch(stmts);
  res.forEach((r, i) => out[owner[i]].push(...(r.results || [])));
  return out;
}
