// The matching behind « Où trouver… ? »: plain words, no network, no AI. Accents,
// capitals, the Ewe and Kabiyè letters and a plural -s don't matter, and a word with
// one typo (two in a long word) is still found. Pure functions, tested on the server side.

const LETTERS = { ɖ: 'd', ɛ: 'e', ɔ: 'o', ƒ: 'f', ŋ: 'n', ʋ: 'v', ɣ: 'g', ɩ: 'i', ʊ: 'u', œ: 'oe', æ: 'ae', ß: 'ss' };

// Little words that say nothing about the action looked for.
const STOP = new Set(
  'a au aux avec ce ces comment d de des du en est et faire fait il je j l la le les ma me mes mon ne ou ouvrir par pas pour qu que quel quelle qui quoi sa se ses son sur ta te tes ton trouver un une vous y the an to of in on for how where do does i my is it and or what find open'.split(' ')
);

export function normalize(s) {
  return String(s || '')
    .toLowerCase()
    .replace(/[ɖɛɔƒŋʋɣɩʊœæß]/g, (c) => LETTERS[c])
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

// "Vaccins" and "vaccin", "animaux" and "animau…": the same word.
const stem = (w) => (w.length > 3 && /[sx]$/.test(w) ? w.slice(0, -1) : w);

export const words = (s) => normalize(s).split(' ').filter(Boolean).map(stem);

// Words of a query, without the little ones (unless nothing else is left).
export function queryWords(q) {
  const all = words(q);
  const kept = all.filter((w) => !STOP.has(w));
  return kept.length ? kept : all;
}

// Edit distance (insert, delete, change, swap two letters), stopped early above max.
export function distance(a, b, max = 2) {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2 = null;
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (prev2 && i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      best = Math.min(best, v);
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

// How well one word of the query matches one word of an entry, from 0 to 1.
export function wordMatch(q, w) {
  if (q === w) return 1;
  if (q.length >= 2 && w.startsWith(q)) return 0.8; // the start of a word: "vac" → "vaccin"
  if (w.length >= 4 && q.startsWith(w)) return 0.7; // "vacciner" → "vaccin"
  if (q.length < 5) return 0; // short words: too many look alike
  const max = q.length >= 8 ? 2 : 1;
  if (distance(q, w, max) <= max) return 0.6; // a typo: "vacin" → "vaccin"
  if (w.length > q.length && distance(q, w.slice(0, q.length), max) <= max) return 0.45; // the start, with a typo
  return 0;
}

// fields: [[words, weight], …] (the title weighs more than the path). The score is 0
// when fewer than half the words of the query are found.
export function score(qWords, fields) {
  if (!qWords.length) return 0;
  let total = 0;
  let found = 0;
  for (const q of qWords) {
    let best = 0;
    for (const [ws, weight] of fields) for (const w of ws) best = Math.max(best, wordMatch(q, w) * weight);
    if (best) found++;
    total += best;
  }
  if (found * 2 < qWords.length) return 0;
  return total * (found === qWords.length ? 1.5 : 0.6); // every word found: well ahead
}
