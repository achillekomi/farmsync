// Writes migrations/0003_template.sql from scripts/template-data.mjs: the "Modèle"
// farm and its default catalogs. Run once (node scripts/make-template-sql.mjs); the
// migration is then committed and never regenerated, since applied migrations must
// not change. Later changes to the template are made in the app by an admin.
import { writeFileSync } from 'node:fs';
import { TABLES, TEMPLATE_FARM_ID, ENUMS } from '../shared/tables.js';
import { check } from '../shared/validate.js';
import * as T from './template-data.mjs';

const ABBR = {
  money_accounts: 'acc', categories: 'cat', units: 'unit', items: 'item', species: 'sp', crops: 'crop', plots: 'plot',
  rations: 'ration', feed_formulas: 'formula', health_plan: 'health', diseases: 'dis', collar_colours: 'colour', customers: 'cust',
};
const idOf = (table, key) => `tpl-${ABBR[table]}-${key}`;
const sql = (v) => (v === null || v === undefined ? 'NULL' : typeof v === 'number' ? String(v) : `'${String(v).replace(/'/g, "''")}'`);

const rows = []; // [table, row]
const add = (table, key, fields) => rows.push([table, { id: idOf(table, key), farm_id: TEMPLATE_FARM_ID, ...fields }]);

for (const r of T.money_accounts) add('money_accounts', r.key, { name: r.name, kind: r.kind, opening_balance: r.opening_balance });
for (const r of T.categories) add('categories', r.key, { name: r.name, direction: r.direction });
for (const r of T.units) add('units', r.key, { name: r.name, kg_equivalent: r.kg_equivalent });
for (const r of T.items)
  add('items', r.key, {
    name: r.name, type: r.type, usual_unit_id: idOf('units', r.unit), reference_price: r.reference_price ?? null,
    stock_alert_threshold: r.stock_alert_threshold ?? null, ingredient: r.ingredient ?? null,
  });
for (const r of T.species) {
  const { key, ...f } = r;
  add('species', key, f);
}
for (const r of T.crops) add('crops', r.key, { name: r.name, days_to_first_harvest: r.days_to_first_harvest, harvest_unit_id: idOf('units', r.unit), irrigated: r.irrigated });
for (const r of T.plots) add('plots', r.key, { name: r.name, kind: r.kind });
for (const r of T.rations)
  add('rations', r.key, {
    species_id: idOf('species', r.species), stage: r.stage, day_from: r.day_from, day_to: r.day_to, grams_per_day: r.grams_per_day,
    feed_id: idOf('items', r.feed), weight_start_kg: r.weight_start_kg, weight_end_kg: r.weight_end_kg, source: r.source,
  });
for (const r of T.feed_formulas)
  add('feed_formulas', r.key, {
    feed_id: idOf('items', r.feed), for_whom: r.for_whom, made_or_bought: 'made',
    ...Object.fromEntries(ENUMS.ingredient.map((ing, i) => [`pct_${ing}`, r.pcts[i]])),
    bag_price: r.bag_price, instructions: r.instructions,
  });
for (const r of T.health_plan)
  add('health_plan', r.key, {
    species_id: idOf('species', r.species), intervention: r.intervention, product_id: idOf('items', r.product),
    age_days: r.age_days, repeat_every_days: r.repeat_every_days, note: r.note,
  });
for (const r of T.diseases) add('diseases', r.key, { name: r.name, alert: r.alert });
for (const r of T.collar_colours) add('collar_colours', r.key, { name: r.name });
for (const r of T.customers) add('customers', r.key, { name: r.name, opening_credit: r.opening_credit });

// Check every row against the registry, and every reference against the rows.
const ids = new Set(rows.map(([, r]) => r.id));
const problems = [];
for (const [table, r] of rows) {
  const def = TABLES[table];
  for (const [c, v] of Object.entries(r)) {
    if (c === 'id') continue;
    if (!def.cols[c]) problems.push(`${r.id}: unknown column ${c}`);
    else if (check(def.cols[c], v, c)) problems.push(`${r.id}: ${check(def.cols[c], v, c)}`);
    if (def.cols[c]?.ref && v !== null && !ids.has(v)) problems.push(`${r.id}: ${c} points to missing ${v}`);
  }
  for (const c of def.required || []) if (r[c] === null || r[c] === undefined) problems.push(`${r.id}: ${c} is required`);
  if (def.check?.(r)) problems.push(`${r.id}: ${def.check(r).message}`);
}
for (const [table, def] of Object.entries(TABLES))
  if (def.siblings)
    for (const [t, r] of rows.filter(([t]) => t === table)) {
      const others = rows.filter(([t2, o]) => t2 === t && o.id !== r.id && o[def.siblings.col] === r[def.siblings.col]).map(([, o]) => o);
      const err = def.siblings.check(r, others);
      if (err) problems.push(`${r.id}: ${err.message}`);
    }
if (problems.length) {
  console.error(problems.join('\n'));
  process.exit(1);
}

const SEQ = "(SELECT value FROM counters WHERE name = 'seq')";
const NOW = '(unixepoch() * 1000)';
const out = [
  '-- The "Modèle" farm and its default catalogs, from the generic Google Sheets template.',
  '-- Generated once by scripts/make-template-sql.mjs from scripts/template-data.mjs; do not',
  '-- edit or regenerate (applied migrations never change). Admins change the template in',
  '-- the app. Creating a farm copies these catalogs and settings to the new farm.',
  '',
];
const farmCols = Object.keys(T.farm);
out.push(
  `INSERT INTO farms (id, ${farmCols.join(', ')}, is_template, default_language, timezone, created_at, updated_at, seq) VALUES (${[
    sql(TEMPLATE_FARM_ID), ...farmCols.map((c) => sql(T.farm[c])), '1', "'fr'", "'Africa/Lome'", NOW, NOW, `${SEQ} + 1`,
  ].join(', ')});`
);
let n = 1;
let current = null;
for (const [table, r] of rows) {
  if (table !== current) out.push('', `-- ${table}`), (current = table);
  n++;
  const cols = Object.keys(r);
  out.push(`INSERT INTO ${table} (${cols.join(', ')}, created_at, updated_at, seq) VALUES (${cols.map((c) => sql(r[c])).join(', ')}, ${NOW}, ${NOW}, ${SEQ} + ${n});`);
}
out.push('', `UPDATE counters SET value = value + ${n} WHERE name = 'seq';`, '');
writeFileSync('migrations/0003_template.sql', out.join('\n'));
console.log(`migrations/0003_template.sql: template farm + ${rows.length} catalog rows`);
