// Thin fetch wrapper. Treats any network failure or timeout as "offline",
// because navigator.onLine is often wrong on weak mobile networks.

export class OfflineError extends Error {}
// `code` is a stable key the UI translates; `message` is the server's English fallback.
export class ApiError extends Error {
  constructor(message, status, code, data) {
    super(message);
    this.status = status;
    this.code = code;
    this.data = data;
  }
}

let simulateOffline = false;
let tokenProvider = () => null;

// What the last request showed: true (the server answered), false (no answer), or null
// (nothing tried since the browser last changed its mind). It wins over
// navigator.onLine, which some browsers get stuck on "offline" while the network works.
let reachable = null;
addEventListener('online', () => (reachable = null));
addEventListener('offline', () => (reachable = null));

export const setSimulateOffline = (v) => (simulateOffline = !!v);
export const isSimulatedOffline = () => simulateOffline;
export const setTokenProvider = (fn) => (tokenProvider = fn);
export const isOnline = () => !simulateOffline && (reachable ?? navigator.onLine);

// How far the phone's clock is from the server's (ms, phone minus server), measured on
// the last answer. A wrong phone date would put wrong dates on every record.
let clockSkew = 0;
export const getClockSkew = () => clockSkew;
export const setClockSkew = (v) => (clockSkew = Number(v) || 0);

async function gzipJson(text) {
  const stream = new Blob([text]).stream().pipeThrough(new CompressionStream('gzip'));
  return new Response(stream).blob();
}

export async function request(method, path, { body, gzip = false, raw = false, timeout = 30000 } = {}) {
  // Only the simulated switch stops a request here: navigator.onLine can say "offline"
  // while the network works, so a real failure is left to fetch and its timeout.
  if (simulateOffline) throw Object.assign(new OfflineError('You are offline'), { code: 'offline' });
  const headers = {};
  const token = tokenProvider();
  if (token) headers.authorization = `Bearer ${token}`;

  let payload;
  if (body instanceof Blob) {
    payload = body;
    headers['content-type'] = body.type || 'application/octet-stream';
  } else if (body !== undefined) {
    const text = JSON.stringify(body);
    headers['content-type'] = 'application/json';
    if (gzip && 'CompressionStream' in self && text.length > 1024) {
      payload = await gzipJson(text);
      headers['x-body-encoding'] = 'gzip';
    } else payload = text;
  }

  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(path, { method, headers, body: payload, signal: ctrl.signal, cache: 'no-store' });
  } catch {
    reachable = false;
    throw new OfflineError('No connection');
  } finally {
    clearTimeout(timer);
  }
  reachable = true;
  const serverDate = Number(res.headers.get('x-server-time')) || Date.parse(res.headers.get('date') || '');
  if (serverDate) clockSkew = Date.now() - serverDate;
  if (!res.ok) {
    const j = await res.json().catch(() => ({}));
    throw new ApiError(j.error || `Server error (${res.status})`, res.status, j.code, j);
  }
  return raw ? res : res.json();
}

export const apiGet = (path, opts) => request('GET', path, opts);
export const apiPost = (path, body, opts) => request('POST', path, { ...opts, body });
export const apiPatch = (path, body, opts) => request('PATCH', path, { ...opts, body });
export const apiPut = (path, body, opts) => request('PUT', path, { ...opts, body });
