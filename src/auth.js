// Password hashing (PBKDF2-SHA256) and signed session tokens (JWT HS256),
// using only the Web Crypto API available in Workers.

const enc = new TextEncoder();
const PBKDF2_ITERATIONS = 100000; // Workers' maximum for PBKDF2
export const TOKEN_TTL_MS = 30 * 24 * 3600 * 1000; // 30 days: survives long offline periods
export const TOKEN_RENEW_BEFORE_MS = 7 * 24 * 3600 * 1000;

const b64url = (bytes) =>
  btoa(String.fromCharCode(...new Uint8Array(bytes))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const fromB64url = (s) =>
  Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/') + '==='.slice((s.length + 3) % 4)), (c) => c.charCodeAt(0));
const hex = (buf) => [...new Uint8Array(buf)].map((b) => b.toString(16).padStart(2, '0')).join('');

export async function hashPassword(password, saltHex) {
  const salt = saltHex ? Uint8Array.from(saltHex.match(/../g).map((h) => parseInt(h, 16))) : crypto.getRandomValues(new Uint8Array(16));
  const key = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, ['deriveBits']);
  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', hash: 'SHA-256', salt, iterations: PBKDF2_ITERATIONS }, key, 256);
  return { hash: hex(bits), salt: hex(salt) };
}

export async function verifyPassword(password, hash, salt) {
  const { hash: candidate } = await hashPassword(password, salt);
  return safeEqual(candidate, hash);
}

// constant-time string compare
export function safeEqual(a, b) {
  if (typeof a !== 'string' || typeof b !== 'string' || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function hmacKey(secret) {
  return crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign', 'verify']);
}

export async function signToken(user, secret) {
  const header = b64url(enc.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const payload = b64url(
    enc.encode(
      JSON.stringify({ sub: user.id, role: user.role, farm: user.farm_id, tv: user.token_version, exp: Date.now() + TOKEN_TTL_MS })
    )
  );
  const sig = await crypto.subtle.sign('HMAC', await hmacKey(secret), enc.encode(`${header}.${payload}`));
  return `${header}.${payload}.${b64url(sig)}`;
}

export async function verifyToken(token, secret) {
  const parts = (token || '').split('.');
  if (parts.length !== 3) return null;
  try {
    const ok = await crypto.subtle.verify('HMAC', await hmacKey(secret), fromB64url(parts[2]), enc.encode(`${parts[0]}.${parts[1]}`));
    if (!ok) return null;
    const payload = JSON.parse(new TextDecoder().decode(fromB64url(parts[1])));
    if (!payload.exp || payload.exp < Date.now()) return null;
    return payload;
  } catch {
    return null; // not base64 / not JSON: just an invalid token
  }
}

export function publicUser(u) {
  return { id: u.id, email: u.email, name: u.name, role: u.role, farm_id: u.farm_id || null, active: u.active };
}
