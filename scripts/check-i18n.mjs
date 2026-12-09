// Checks the translations and the service worker's file list:
// - fr, en and ee have exactly the same keys, and no fr value is empty;
// - every t('literal.key') used in public/js exists in fr;
// - the app shell list in sw.js names every file the app loads, and only existing files.
import { readFileSync, readdirSync, statSync, existsSync } from 'node:fs';

globalThis.document = { documentElement: {} };
const { DICTS } = await import('../public/js/i18n.js');
const errors = [];
const keys = (d) => Object.keys(d).sort().join('\n');
for (const lang of ['en', 'ee', 'kbp']) if (keys(DICTS[lang]) !== keys(DICTS.fr)) errors.push(`${lang} keys differ from fr`);
for (const [k, v] of Object.entries(DICTS.fr)) if (!v) errors.push(`fr ${k} is empty`);

// Labels built from the registry (forms and lists): every catalog column, choice and table.
const { TABLES, CATALOG_TABLES, ENUMS, LANGS } = await import('../shared/tables.js');
const has = (k) => k in DICTS.fr;
const RECORDS = ['batches', 'animals', 'livestock_events', 'control_weighings', 'matings', 'couple_checks', 'egg_collections', 'broods', 'batch_moves', 'stock_movements', 'town_trips', 'feed_batches_made', 'feed_bags', 'sales', 'repayments', 'cash_entries', 'vet_visits', 'owner_expenses', 'fixed_charges', 'investments', 'crop_cycles', 'harvests', 'rainfall', 'soil_tests', 'fuel_log', 'attendance', 'payments', 'work_tasks', 'market_prices', 'machines', 'machine_events'];
for (const table of [...CATALOG_TABLES, 'farms', ...RECORDS]) {
  for (const col of Object.keys(TABLES[table].cols))
    if (col !== 'farm_id' && col !== 'timezone' && !has(`col.${table}.${col}`) && !has(`col.${col}`)) errors.push(`no label for ${table}.${col} (col.${col})`);
  if (CATALOG_TABLES.includes(table)) for (const k of [`table.${table}`, `table.${table}.hint`, `settings.new.${table}`]) if (!has(k)) errors.push(`missing ${k}`);
}
for (const v of [...Object.values(ENUMS).flat(), ...LANGS]) if (!has(`enum.${v}`)) errors.push(`missing enum.${v}`);
// Every problem code a registry rule or the family check can return has a message.
const sources = ['shared/tables.js', 'shared/livestock.js', 'shared/stock.js', 'shared/money.js', 'shared/fieldwork.js', 'shared/report.js', 'shared/vet.js', 'shared/machines.js'].map((f) => readFileSync(f, 'utf8')).join('\n');
for (const m of sources.matchAll(/code: '([a-z_]+)'/g)) if (!has(`err.${m[1]}`) && !has(`family.${m[1]}`) && !has(`fc.${m[1]}`)) errors.push(`missing err.${m[1]}`);

// « Où trouver… ? »: every action has a title and words, and its path only known texts.
const { ENTRIES, pathKeys } = await import('../public/js/find-index.js');
const ids = new Set();
for (const [id, hash, path] of ENTRIES) {
  if (ids.has(id)) errors.push(`find-index: ${id} twice`);
  ids.add(id);
  for (const k of [`find.e.${id}`, `find.w.${id}`, ...pathKeys(path).filter((k) => k !== '@money')]) if (!has(k)) errors.push(`find-index ${id}: missing ${k}`);
  if (hash && !/^#\/[a-z]/.test(hash)) errors.push(`find-index ${id}: bad screen ${hash}`);
}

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
