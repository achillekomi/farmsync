// Checks the translations and the service worker's file list:
// - fr, en and ee have exactly the same keys, and no fr value is empty;
// - every t('literal.key') used in public/js exists in fr;
// - the app shell list in sw.js names every file the app loads, and only existing files.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';

globalThis.document = { documentElement: {} };
const { DICTS } = await import('../public/js/i18n.js');
const errors = [];
const keys = (d) => Object.keys(d).sort().join('\n');
for (const lang of ['en', 'ee']) if (keys(DICTS[lang]) !== keys(DICTS.fr)) errors.push(`${lang} keys differ from fr`);
for (const [k, v] of Object.entries(DICTS.fr)) if (!v) errors.push(`fr ${k} is empty`);

const files = [];
(function walk(dir) {
  for (const f of readdirSync(dir)) {
    const p = `${dir}/${f}`;
    if (statSync(p).isDirectory()) walk(p);
    else if (f.endsWith('.js')) files.push(p);
  }
})('public/js');
for (const f of files.filter((x) => !x.endsWith('/i18n.js'))) {
  const src = readFileSync(f, 'utf8');
  for (const m of src.matchAll(/\bt\(\s*'([a-zA-Z_.]+)'/g)) if (!(m[1] in DICTS.fr)) errors.push(`${f}: unknown key ${m[1]}`);
}

const sw = readFileSync('public/sw.js', 'utf8');
const shell = [...sw.matchAll(/^\s*'(\/[^']*)'/gm)].map((m) => m[1]);
for (const p of shell) if (p !== '/' && !existsSync(`public${p}`) && !p.startsWith('/shared/')) errors.push(`sw.js lists missing ${p}`);
for (const p of shell) if (p.startsWith('/shared/') && !existsSync(`shared${p.slice(7)}`)) errors.push(`sw.js lists missing ${p}`);
for (const f of files) if (!shell.includes(f.slice('public'.length))) errors.push(`sw.js does not precache ${f}`);
for (const f of readdirSync('shared')) if (f.endsWith('.js') && !shell.includes(`/shared/${f}`)) errors.push(`sw.js does not precache /shared/${f}`);

if (errors.length) {
  console.error(errors.join('\n'));
  process.exit(1);
}
console.log(`translations OK (${Object.keys(DICTS.fr).length} keys), service worker list OK (${shell.length} files)`);
