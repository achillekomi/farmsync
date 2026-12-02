// A small QR code encoder (byte mode, error correction level M, versions 1 to 10, up to
// 213 bytes), written here because the app has no npm dependencies. It follows the
// ISO/IEC 18004 steps: data bits, Reed-Solomon blocks, interleaving, function patterns,
// zigzag placement, the least penalised of the 8 masks, format and version bits.
// qrMatrix(text) -> array of rows of booleans (true = dark); qrSvg(text) -> an <svg>.

// Per version (index 1–10), level M: [total codewords, EC codewords per block, blocks in group 1, data per block in group 1, blocks in group 2].
const M = [null, [26, 10, 1, 16, 0], [44, 16, 1, 28, 0], [70, 26, 1, 44, 0], [100, 18, 2, 32, 0], [134, 24, 2, 43, 0], [172, 16, 4, 27, 0], [196, 18, 4, 31, 0], [242, 22, 2, 38, 2], [292, 22, 3, 36, 2], [346, 26, 4, 43, 1]];
const ALIGN = [null, [], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];

const dataCodewords = (v) => M[v][2] * M[v][3] + M[v][4] * (M[v][3] + 1);

// Galois field GF(256) with the QR polynomial 0x11D.
const EXP = new Uint8Array(512);
const LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  EXP[i] = x;
  LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
for (let i = 255; i < 512; i++) EXP[i] = EXP[i - 255];
const mul = (a, b) => (a && b ? EXP[LOG[a] + LOG[b]] : 0);

function generator(n) {
  let g = [1];
  for (let i = 0; i < n; i++) {
    const next = new Array(g.length + 1).fill(0);
    for (let j = 0; j < g.length; j++) {
      next[j] ^= g[j];
      next[j + 1] ^= mul(g[j], EXP[i]);
    }
    g = next;
  }
  return g;
}

function ecc(data, n) {
  const g = generator(n);
  const rem = new Array(n).fill(0);
  for (const b of data) {
    const factor = b ^ rem.shift();
    rem.push(0);
    for (let i = 0; i < n; i++) rem[i] ^= mul(g[i + 1], factor);
  }
  return rem;
}

function codewords(bytes) {
  let v = 1;
  while (v <= 10 && 4 + (v < 10 ? 8 : 16) + bytes.length * 8 > dataCodewords(v) * 8) v++;
  if (v > 10) throw new Error('qr_too_long');
  const cap = dataCodewords(v) * 8;
  const bits = [];
  const put = (val, len) => {
    for (let i = len - 1; i >= 0; i--) bits.push((val >>> i) & 1);
  };
  put(0b0100, 4);
  put(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) put(b, 8);
  put(0, Math.min(4, cap - bits.length));
  while (bits.length % 8) bits.push(0);
  for (let pad = 0xec; bits.length < cap; pad ^= 0xec ^ 0x11) put(pad, 8);
  const data = [];
  for (let i = 0; i < bits.length; i += 8) data.push(bits.slice(i, i + 8).reduce((n, b) => (n << 1) | b, 0));

  // Split into blocks, add the error correction, interleave.
  const [, ecLen, g1, len1, g2] = M[v];
  const blocks = [];
  let k = 0;
  for (let i = 0; i < g1 + g2; i++) {
    const len = i < g1 ? len1 : len1 + 1;
    const d = data.slice(k, k + len);
    k += len;
    blocks.push({ d, e: ecc(d, ecLen) });
  }
  const out = [];
  for (let i = 0; i <= len1; i++) for (const b of blocks) if (i < b.d.length) out.push(b.d[i]);
  for (let i = 0; i < ecLen; i++) for (const b of blocks) out.push(b.e[i]);
  return { v, out };
}

// BCH remainder of `value` (already shifted) by the generator `poly`.
function bch(value, poly) {
  const deg = Math.floor(Math.log2(poly));
  while (value && Math.floor(Math.log2(value)) >= deg) value ^= poly << (Math.floor(Math.log2(value)) - deg);
  return value;
}

const MASKS = [
  (r, c) => (r + c) % 2 === 0,
  (r) => r % 2 === 0,
  (r, c) => c % 3 === 0,
  (r, c) => (r + c) % 3 === 0,
  (r, c) => (Math.floor(r / 2) + Math.floor(c / 3)) % 2 === 0,
  (r, c) => ((r * c) % 2) + ((r * c) % 3) === 0,
  (r, c) => (((r * c) % 2) + ((r * c) % 3)) % 2 === 0,
  (r, c) => (((r + c) % 2) + ((r * c) % 3)) % 2 === 0,
];

function build(v, words, mask) {
  const n = 17 + 4 * v;
  const m = Array.from({ length: n }, () => new Array(n).fill(false));
  const fixed = Array.from({ length: n }, () => new Array(n).fill(false));
  const set = (r, c, dark) => {
    m[r][c] = dark;
    fixed[r][c] = true;
  };

  // Finder patterns with their white separators.
  for (const [r0, c0] of [[0, 0], [0, n - 7], [n - 7, 0]])
    for (let r = -1; r <= 7; r++)
      for (let c = -1; c <= 7; c++) {
        const rr = r0 + r;
        const cc = c0 + c;
        if (rr < 0 || cc < 0 || rr >= n || cc >= n) continue;
        const ring = Math.max(Math.abs(r - 3), Math.abs(c - 3));
        set(rr, cc, ring !== 2 && ring !== 4);
      }
  // Timing patterns.
  for (let i = 8; i < n - 8; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Alignment patterns (not over the finders).
  const al = ALIGN[v];
  for (const r of al)
    for (const c of al) {
      if ((r === 6 && c === 6) || (r === 6 && c === al[al.length - 1]) || (r === al[al.length - 1] && c === 6)) continue;
      for (let dr = -2; dr <= 2; dr++) for (let dc = -2; dc <= 2; dc++) set(r + dr, c + dc, Math.max(Math.abs(dr), Math.abs(dc)) !== 1);
    }
  // Format bits: level M is 00; 15 bits with BCH, masked with 0x5412.
  const fmtData = (0b00 << 3) | mask;
  const fmt = ((fmtData << 10) | bch(fmtData << 10, 0x537)) ^ 0x5412;
  const bit = (x, i) => ((x >>> i) & 1) === 1;
  for (let i = 0; i <= 5; i++) set(i, 8, bit(fmt, i));
  set(7, 8, bit(fmt, 6));
  set(8, 8, bit(fmt, 7));
  set(8, 7, bit(fmt, 8));
  for (let i = 9; i < 15; i++) set(8, 14 - i, bit(fmt, i));
  for (let i = 0; i < 8; i++) set(8, n - 1 - i, bit(fmt, i));
  for (let i = 8; i < 15; i++) set(n - 15 + i, 8, bit(fmt, i));
  set(n - 8, 8, true); // the dark module
  // Version bits (versions 7 and up).
  if (v >= 7) {
    const ver = (v << 12) | bch(v << 12, 0x1f25);
    for (let i = 0; i < 18; i++) {
      const a = n - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, bit(ver, i));
      set(b, a, bit(ver, i));
    }
  }

  // Data in a zigzag from the bottom right, two columns at a time, skipping column 6.
  const fn = MASKS[mask];
  let i = 0;
  for (let right = n - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < n; vert++)
      for (let j = 0; j < 2; j++) {
        const c = right - j;
        const upward = ((right + 1) & 2) === 0;
        const r = upward ? n - 1 - vert : vert;
        if (fixed[r][c]) continue;
        const dark = i < words.length * 8 ? ((words[i >>> 3] >>> (7 - (i & 7))) & 1) === 1 : false;
        i++;
        m[r][c] = dark !== fn(r, c);
      }
  }
  return m;
}

// The four penalty rules of the standard; the mask with the lowest score is kept.
function penalty(m) {
  const n = m.length;
  let p = 0;
  const lines = [...m, ...m[0].map((_, c) => m.map((row) => row[c]))];
  for (const line of lines) {
    let run = 1;
    for (let i = 1; i <= n; i++) {
      if (i < n && line[i] === line[i - 1]) run++;
      else {
        if (run >= 5) p += run - 2;
        run = 1;
      }
    }
    const s = line.map((x) => (x ? '1' : '0')).join('');
    for (const pat of ['10111010000', '00001011101']) for (let k = s.indexOf(pat); k !== -1; k = s.indexOf(pat, k + 1)) p += 40;
  }
  let dark = 0;
  for (let r = 0; r < n; r++)
    for (let c = 0; c < n; c++) {
      if (m[r][c]) dark++;
      if (r < n - 1 && c < n - 1 && m[r][c] === m[r][c + 1] && m[r][c] === m[r + 1][c] && m[r][c] === m[r + 1][c + 1]) p += 3;
    }
  p += Math.floor(Math.abs((dark * 100) / (n * n) - 50) / 5) * 10;
  return p;
}

export function qrMatrix(text, onlyMask = null) {
  const { v, out } = codewords([...new TextEncoder().encode(text)]);
  if (onlyMask !== null) return build(v, out, onlyMask);
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    const m = build(v, out, mask);
    const p = penalty(m);
    if (!best || p < best.p) best = { m, p };
  }
  return best.m;
}

// An SVG with a 4-module quiet zone, one path, crisp at any size.
export function qrSvg(text, label = '') {
  const m = qrMatrix(text);
  const n = m.length + 8;
  let d = '';
  m.forEach((row, r) => row.forEach((dark, c) => dark && (d += `M${c + 4} ${r + 4}h1v1h-1z`)));
  return `<svg class="qr" viewBox="0 0 ${n} ${n}" shape-rendering="crispEdges" role="img"${label ? ` aria-label="${label.replace(/[&<>"']/g, '')}"` : ''}><rect width="${n}" height="${n}" fill="#fff"/><path d="${d}" fill="#000"/></svg>`;
}
