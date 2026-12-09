// Sync protocol, generic over the table registry (shared/tables.js).
//
// PUSH  POST /api/sync/push  { mutations: [{ id, table, row_id, fields, ts }] }
//   Each mutation is a partial patch (only the fields the person changed); a deletion
//   carries a `reason`. The server
//   merges field by field: concurrent edits to different fields of a row both survive;
//   for the same field, the last change to reach the server wins. Mutations are
//   processed in order against an in-memory state, so a phone can create a parent and
//   its children in one push. Every accepted change gets a new global `seq`, and all of
//   them are written in one atomic DB.batch().
//
//   Every correction or deletion of an existing row is written to change_log (who,
//   when, old and new values, reason) in the same batch. Creating a farm copies the
//   template farm's catalogs and settings to it, also in the same batch.
//
// PULL  GET /api/sync/pull?since=<seq>
//   Every row of the person's farms with seq > since, paginated across tables, without
//   the tables and columns their role on that farm may not see.

import {
  TABLES, SYNCED_TABLES, CATALOG_TABLES, TEMPLATE_FARM_ID, can, visibleTo, hiddenFor, childrenOf, refCols, needsDeleteReason, canWriteCol, fillsLater,
  OWNER_ACCOUNT_KINDS, OWNER_ACCOUNT_TABLES, seesOwnerAccounts, ownerPart,
} from '../shared/tables.js';
import { check, isId } from '../shared/validate.js';
import { signToken, profile, TOKEN_RENEW_BEFORE_MS } from './auth.js';
import { NEXT_SEQ, CUR_SEQ, selectIn, selectInMany } from './http.js';
import { countryOf, countrySettings, countryRows, COUNTRIES } from '../shared/countries.js';

export const MAX_MUTATIONS = 200;
export const PULL_PAGE = 500;
const MAX_BACKDATE_MS = 90 * 24 * 3600 * 1000;
const APPLIED_TTL_MS = 180 * 24 * 3600 * 1000; // idempotency records older than this are pruned
const MAX_REASON = 500;
// Farm settings a new farm takes from the template when the admin leaves them empty.
const TEMPLATE_SETTINGS = Object.keys(TABLES.farms.cols).filter(
  (c) => !['name', 'location', 'default_language', 'timezone', 'owner_name', 'manager_name', 'report_recipients', 'report_from', 'accountant_emails'].includes(c)
);

const label = (col) => col.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const farmOf = (table, rowId, row) => (TABLES[table].scope === 'id' ? rowId : row?.[TABLES[table].scope]);

// The parent table of a row, for fixed and polymorphic parents.
function parentTable(def, row) {
  const p = def.parent;
  if (!p) return null;
  if (p.table) return p.table;
  return p.tables.includes(row?.[p.tableCol]) ? row[p.tableCol] : null;
}

// The owner's accounts (bank, tontine) and the records that go through them, which
// managers and viewers never see: { accounts: Set of ids, records: Set of 'table:id' }.
const NO_PRIVATE = { accounts: new Set(), records: new Set() };
const KINDS_SQL = OWNER_ACCOUNT_KINDS.map((k) => `'${k}'`).join(', ');
export const OWNER_ACCOUNTS_SQL = `SELECT id FROM money_accounts WHERE kind IN (${KINDS_SQL})`;

// From rows already loaded (the push's in-memory state).
function privateFrom(state) {
  const accounts = new Set([...state.money_accounts.values()].filter((a) => OWNER_ACCOUNT_KINDS.includes(a.kind)).map((a) => a.id));
  const records = new Set();
  for (const t of OWNER_ACCOUNT_TABLES)
    for (const r of state[t].values()) if (accounts.has(r[TABLES[t].onOwnerAccount.col])) records.add(`${t}:${r.id}`);
  return { accounts, records };
}

// What of this row is the owner's, for this role: 'row', columns to empty, or null.
export function ownersPart(role, table, row, priv) {
  if (seesOwnerAccounts(role)) return null;
  const parent = TABLES[table].parent;
  // A photo of a sale paid into the bank goes with the sale.
  if (parent?.tables && priv.records.has(`${row[parent.tableCol]}:${row[parent.col]}`)) return 'row';
  return ownerPart(table, row, (id) => priv.accounts.has(id));
}

// A row as this person may see it: null when their role on its farm can't read the
// table or the row is the owner's, otherwise without the columns hidden from that role
// (and with the owner's part emptied).
export function visibleRow(ctx, table, row, priv = NO_PRIVATE) {
  if (!row) return null;
  const role = ctx.roleOn(farmOf(table, row.id, row));
  if (!can(table, role, 'read')) return null;
  // A photo of a record this role can't read (an owner's expense, an investment) is
  // not sent either, not even its details.
  const parent = TABLES[table].parent;
  if (parent?.tables && !can(row[parent.tableCol], role, 'read')) return null;
  const part = ownersPart(role, table, row, priv);
  if (part === 'row') return null;
  const hidden = hiddenFor(table, role);
  if (!hidden.length && !part) return row;
  const out = { ...row };
  for (const c of part || []) out[c] = null;
  for (const c of hidden) delete out[c];
  return out;
}

// created_at is when the person did it on their phone (shown in the UI), not when it
// reached the server. It is display-only: ordering and sync use `seq`. A clock that is
// ahead, or more than MAX_BACKDATE_MS behind, is replaced by server time.
const clampTs = (ts, now) => (Number.isInteger(ts) && ts <= now && ts >= now - MAX_BACKDATE_MS ? ts : now);

// Errors D1 raises for one specific bad statement (as opposed to an outage).
const isDataError = (err) => /SQLITE_CONSTRAINT|D1_TYPE_ERROR/.test(`${err?.message} ${err?.cause?.message}`);

const reasonOf = (m) => (typeof m.reason === 'string' ? m.reason.trim().slice(0, MAX_REASON) : '');

class Reject {
  constructor(code, reason, details) {
    this.code = code;
    this.reason = reason;
    this.details = details;
  }
}
const no = (code, reason, details) => new Reject(code, reason, details);
// A rule's problem ({ code, message, ...details }) as a rejection; the details let the
// phone fill in its translated message.
const fromRule = ({ code, message, ...details }) => no(code, message, details);

// Field checks that need nothing but the patch itself.
function validateFields(table, fields) {
  const def = TABLES[table];
  for (const [col, value] of Object.entries(fields)) {
    if (col === 'deleted') {
      if (value !== 0 && value !== 1) return no('invalid', 'Invalid deleted flag');
      continue;
    }
    const rule = def.cols[col];
    if (!rule) return no('readonly_field', `${label(col)} can’t be changed from the app`);
    const err = check(rule, value, label(col));
    if (err) return no('invalid', err);
    if ((def.required || []).includes(col) && (value === null || value === '')) return no('invalid', `${label(col)} is required`);
  }
  return null;
}

export async function handlePush(body, env, ctx) {
  const all = Array.isArray(body?.mutations) ? body.mutations : [];
  if (all.length > MAX_MUTATIONS) return { status: 413, body: { error: `Send at most ${MAX_MUTATIONS} changes per request`, code: 'too_many' } };
  const db = env.DB;
  const user = ctx.user;

  const ok = (m) =>
    m && isId(m.id) && typeof m.table === 'string' && Object.hasOwn(TABLES, m.table) && isId(m.row_id) && m.fields && typeof m.fields === 'object' && !Array.isArray(m.fields);
  const muts = all.filter(ok);
  const rejected = all
    .filter((m) => !ok(m))
    .map((m) => ({ id: typeof m?.id === 'string' ? m.id : null, reason: 'This change could not be read', code: 'malformed', table: null, row_id: null, row: null }));

  // 1. Idempotency: skip mutations already applied (retries after a dropped connection).
  const already = new Set((await selectIn(db, 'SELECT id FROM applied_mutations WHERE id IN (?)', muts.map((m) => m.id))).map((r) => r.id));

  // 2. Load, in bulk, every row touched, their parents, the rows they refer to, the
  //    farms involved and, for deletions, the live children that a cascade will reach.
  //    Each round is one DB.batch (D1 counts a batch as one query).
  const state = Object.fromEntries(SYNCED_TABLES.map((t) => [t, new Map()]));
  const want = Object.fromEntries(SYNCED_TABLES.map((t) => [t, new Set()]));
  const loadRound = async () => {
    const tables = SYNCED_TABLES.filter((t) => [...want[t]].some((id) => !state[t].has(id)));
    const results = await selectInMany(
      db,
      tables.map((t) => ({ sql: `SELECT * FROM ${t} WHERE id IN (?)`, ids: [...want[t]].filter((id) => !state[t].has(id)) }))
    );
    for (const t of SYNCED_TABLES) want[t].clear();
    tables.forEach((t, i) => results[i].forEach((r) => state[t].set(r.id, r)));
    return tables.length;
  };
  const wantRefs = (table, row) => {
    const def = TABLES[table];
    const farm = def.scope === 'id' ? row.id : row[def.scope];
    if (isId(farm)) want.farms.add(farm);
    const pt = parentTable(def, row);
    if (pt && isId(row[def.parent.col])) want[pt].add(row[def.parent.col]);
    for (const [c, t] of refCols(table)) if (isId(row[c])) want[t].add(row[c]);
  };
  const farmCreates = muts.filter((m) => m.table === 'farms' && !already.has(m.id) && m.fields.deleted !== 1);
  // A farm created, or whose country (time zone) is set: the template gives the defaults.
  const needsTemplate = farmCreates.length > 0 || muts.some((m) => m.table === 'farms' && m.fields.timezone !== undefined);
  if (needsTemplate) want.farms.add(TEMPLATE_FARM_ID);
  for (const m of muts) {
    want[m.table].add(m.row_id);
    wantRefs(m.table, { id: m.row_id, ...m.fields });
  }
  // Rows first, then the parents and farms of rows already on the server.
  for (let round = 0; round < 3; round++) {
    if (!(await loadRound())) break;
    for (const t of SYNCED_TABLES) for (const r of state[t].values()) wantRefs(t, r);
  }
  await loadRound();

  // Rows checked together with the ones being written (e.g. the stages of a species),
  // and the template's catalogs when a farm is being created.
  const siblingKeys = new Map(); // table -> Set of values of its siblings column
  for (const m of muts) {
    const sib = TABLES[m.table].siblings;
    if (!sib) continue;
    const v = m.fields[sib.col] ?? state[m.table].get(m.row_id)?.[sib.col];
    if (isId(v)) (siblingKeys.get(m.table) || siblingKeys.set(m.table, new Set()).get(m.table)).add(v);
  }
  const extra = [
    ...[...siblingKeys].map(([t, vals]) => ({ table: t, sql: `SELECT * FROM ${t} WHERE deleted = 0 AND ${TABLES[t].siblings.col} IN (?)`, ids: vals })),
    ...(needsTemplate
      ? CATALOG_TABLES.map((t) => ({ table: t, template: true, sql: `SELECT * FROM ${t} WHERE deleted = 0 AND farm_id IN (?) ORDER BY seq`, ids: [TEMPLATE_FARM_ID] }))
      : []),
  ];
  const template = {}; // catalog table -> template rows
  (await selectInMany(db, extra)).forEach((rows, i) => {
    const { table, template: isTemplate } = extra[i];
    if (isTemplate) template[table] = rows;
    else for (const r of rows) if (!state[table].has(r.id)) state[table].set(r.id, r);
  });

  // Live descendants of rows being deleted, level by level.
  let deleting = new Map(); // table -> Set of ids
  for (const m of muts) if (m.fields.deleted === 1) (deleting.get(m.table) || deleting.set(m.table, new Set()).get(m.table)).add(m.row_id);
  while (deleting.size) {
    const next = new Map();
    for (const [table, ids] of deleting)
      for (const child of childrenOf(table)) {
        const p = TABLES[child].parent;
        const extra = p.tables ? ` AND ${p.tableCol} = ?` : '';
        const rows = await selectIn(db, `SELECT * FROM ${child} WHERE deleted = 0 AND ${p.col} IN (?)${extra}`, ids, p.tables ? [table] : []);
        for (const r of rows) {
          if (state[child].has(r.id)) continue;
          state[child].set(r.id, r);
          (next.get(child) || next.set(child, new Set()).get(child)).add(r.id);
        }
      }
    deleting = next;
  }
  // A farm with people still on it can't be deleted.
  const farmDeletes = muts.filter((m) => m.table === 'farms' && m.fields.deleted === 1).map((m) => m.row_id);
  const farmsWithPeople = new Set(
    (await selectIn(db, 'SELECT DISTINCT farm_id FROM farm_members WHERE deleted = 0 AND farm_id IN (?)', farmDeletes)).map((r) => r.farm_id)
  );

  // 3. Validate, authorize and build one atomic batch.
  const priv = privateFrom(state);
  const now = Date.now();
  const stmts = [];
  const applied = [];
  const fresh = []; // mutations in this batch that write something
  const goneFiles = []; // R2 keys of files deleted by this batch

  const tombstone = (table, id) => {
    const row = state[table].get(id);
    if (!row || row.deleted) return;
    stmts.push(db.prepare(NEXT_SEQ));
    stmts.push(db.prepare(`UPDATE ${table} SET deleted = 1, updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(user.id, now, id));
    state[table].set(id, { ...row, deleted: 1 });
    if (TABLES[table].files) goneFiles.push(`att/${id}`);
    cascade(table, id);
  };
  // Each child gets its own seq so the tombstone reaches every phone.
  const cascade = (table, id) => {
    for (const child of childrenOf(table)) {
      const p = TABLES[child].parent;
      for (const r of state[child].values())
        if (!r.deleted && r[p.col] === id && (!p.tables || r[p.tableCol] === table)) tombstone(child, r.id);
    }
  };

  // History of corrections and deletions: { column: [old, new] } and the reason.
  const logChange = (m, existing, fields, op) => {
    const def = TABLES[m.table];
    const changes = {};
    if (op === 'delete') {
      for (const c of Object.keys(def.cols)) if (existing[c] !== null && existing[c] !== undefined) changes[c] = [existing[c], null];
    } else for (const [c, v] of Object.entries(fields)) if (c !== 'deleted' && existing[c] !== v) changes[c] = [existing[c] ?? null, v];
    if (op !== 'delete' && !Object.keys(changes).length) return;
    stmts.push(db.prepare(NEXT_SEQ));
    stmts.push(
      db.prepare(
        `INSERT INTO change_log (id, farm_id, table_name, row_id, op, changes, reason, created_by, created_at, updated_by, updated_at, seq) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ${CUR_SEQ})`
      ).bind(crypto.randomUUID(), farmOf(m.table, m.row_id, existing), m.table, m.row_id, op, JSON.stringify(changes), reasonOf(m) || null, user.id, now, user.id, now)
    );
  };

  // A new farm gets its own copy of the template's catalogs, with new ids and its
  // references rewired to the copies. One counter bump per table; each row takes the
  // next value down from it.
  // A farm outside Togo gets its country's accounts and crops (shared/countries.js).
  const copyTemplate = (farmId) => {
    const country = countryOf(state.farms.get(farmId));
    const source = Object.fromEntries(CATALOG_TABLES.map((t) => [t, countryRows(country, t, template[t] || [], template.units || [])]));
    const ids = new Map();
    for (const t of CATALOG_TABLES) for (const r of source[t]) ids.set(r.id, crypto.randomUUID());
    for (const t of CATALOG_TABLES) {
      const rows = source[t];
      if (!rows.length) continue;
      const cols = Object.keys(TABLES[t].cols).filter((c) => c !== 'farm_id');
      const refs = new Set(refCols(t).map(([c]) => c));
      stmts.push(db.prepare(`UPDATE counters SET value = value + ${rows.length} WHERE name = 'seq'`));
      rows.forEach((r, i) => {
        const names = ['id', 'farm_id', ...cols, 'created_by', 'created_at', 'updated_by', 'updated_at'];
        const values = [ids.get(r.id), farmId, ...cols.map((c) => (refs.has(c) && r[c] ? ids.get(r[c]) ?? null : r[c] ?? null)), user.id, now, user.id, now];
        stmts.push(db.prepare(`INSERT INTO ${t} (${names.join(', ')}, seq) VALUES (${names.map(() => '?').join(', ')}, ${CUR_SEQ} - ${rows.length - 1 - i})`).bind(...values));
      });
    }
  };

  // A farm that changes country (its time zone): what still has the old country's
  // defaults takes the new one's (shared/countries.js): sowing months and languages
  // (added to `fields`), mobile money account names, and the new country's crops that the
  // farm lacks. What the owner changed stays as it is; nothing is deleted.
  const tplName = (id) => (template.money_accounts || []).find((r) => r.id === id)?.name;
  const tplFarm = () => state.farms.get(TEMPLATE_FARM_ID) || {};
  const changeCountry = (farmId, existing, fields) => {
    const from = countryOf(existing);
    const to = countryOf({ timezone: fields.timezone });
    if (from === to) return;
    const settingOf = (country, c) => countrySettings(country)[c] ?? tplFarm()[c] ?? null;
    for (const c of new Set([...Object.keys(countrySettings(from)), ...Object.keys(countrySettings(to))]))
      if (fields[c] === undefined && (existing[c] ?? null) === settingOf(from, c)) fields[c] = settingOf(to, c);
    const later = [];
    const accounts = { ...COUNTRIES[from].accounts, ...COUNTRIES[to].accounts };
    for (const id of Object.keys(accounts)) {
      const before = COUNTRIES[from].accounts?.[id] ?? tplName(id);
      const after = COUNTRIES[to].accounts?.[id] ?? tplName(id);
      if (!before || !after || before === after) continue;
      later.push(db.prepare(NEXT_SEQ));
      later.push(
        db.prepare(`UPDATE money_accounts SET name = ?, updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE farm_id = ? AND name = ? AND deleted = 0`).bind(after, user.id, now, farmId, before)
      );
    }
    for (const r of countryRows(to, 'crops', [], template.units || [])) {
      later.push(db.prepare(NEXT_SEQ));
      later.push(
        db
          .prepare(
            `INSERT INTO crops (id, farm_id, name, days_to_first_harvest, harvest_unit_id, irrigated, crop_type, created_by, created_at, updated_by, updated_at, seq)
             SELECT ?, ?, ?, ?, (SELECT u.id FROM units u JOIN units t ON t.id = ? AND u.name = t.name WHERE u.farm_id = ? AND u.deleted = 0 LIMIT 1), ?, ?, ?, ?, ?, ?, ${CUR_SEQ}
             WHERE NOT EXISTS (SELECT 1 FROM crops WHERE farm_id = ? AND deleted = 0 AND lower(name) = lower(?))`
          )
          .bind(crypto.randomUUID(), farmId, r.name, r.days_to_first_harvest, r.harvest_unit_id, farmId, r.irrigated, r.crop_type, user.id, now, user.id, now, farmId, r.name)
      );
    }
    return later;
  };

  function decide(m, existing, fields) {
    const def = TABLES[m.table];
    if (def.serverManaged) return no('readonly_table', 'This can only be changed by an admin or the farm owner, online');
    const bad = validateFields(m.table, fields);
    if (bad) return bad;
    if (existing?.deleted) return no('deleted', 'This item was deleted');

    const merged = { ...(existing || {}), ...fields, id: m.row_id };
    if (!existing) {
      // A new farm starts with the template's settings where none were given.
      const tpl = m.table === 'farms' && state.farms.get(TEMPLATE_FARM_ID);
      if (tpl) for (const c of TEMPLATE_SETTINGS) if (merged[c] === undefined || merged[c] === null) merged[c] = tpl[c];
      for (const [c, v] of Object.entries(def.defaults || {})) if (merged[c] === undefined || merged[c] === null) merged[c] = v;
      // A farm outside Togo: its country's sowing months and languages (shared/countries.js).
      if (m.table === 'farms') for (const [c, v] of Object.entries(countrySettings(countryOf(merged)))) if (fields[c] === undefined) merged[c] = v;
      const missing = (def.required || []).find((c) => merged[c] === undefined || merged[c] === null || merged[c] === '');
      if (missing) return no('invalid', `${label(missing)} is required`);
    } else {
      for (const c of def.immutableAfterCreate || [])
        if (c in fields && fields[c] !== existing[c]) return no('immutable', `${label(c)} can’t be changed once saved`);
    }

    const farmId = farmOf(m.table, m.row_id, merged);
    const role = ctx.roleOn(farmId);
    if (m.table !== 'farms') {
      const farm = state.farms.get(farmId);
      if (!farm || farm.deleted) return no('no_farm', 'Farm not found');
    }
    const op = !existing ? 'create' : fields.deleted === 1 ? 'delete' : 'update';
    const allowed = can(m.table, role, op);
    if (!role || !can(m.table, role, 'read')) return no('forbidden', 'This belongs to a farm you don’t have access to');
    if (!allowed) return no('forbidden', { create: 'You aren’t allowed to add this', update: 'You aren’t allowed to change this', delete: 'You aren’t allowed to delete this' }[op]);
    if (allowed === 'own' && existing.created_by !== user.id) return no('forbidden', 'You can only change what you added');
    const hidden = hiddenFor(m.table, role).find((c) => c in fields);
    if (hidden) return no('forbidden', `You aren’t allowed to change ${label(hidden).toLowerCase()}`);
    const notMine = Object.keys(fields).find((c) => !canWriteCol(m.table, role, c));
    if (notMine) return no('forbidden', `Only the owner can set ${label(notMine).toLowerCase()}`);
    const later = op === 'update' && fillsLater(m.table, role);
    if (later) {
      const locked = Object.keys(fields).find((c) => !later.includes(c) || (existing[c] !== null && existing[c] !== undefined && existing[c] !== fields[c]));
      if (locked) return no('forbidden', `Only the owner can change ${label(locked).toLowerCase()}`);
    }
    // The owner's rows don't exist for a manager or a viewer.
    if (existing && ownersPart(role, m.table, existing, priv) === 'row') return no('forbidden', 'This belongs to a farm you don’t have access to');
    // An account can't move between the daily cash and the owner's accounts: phones
    // that hold it, and the records that went through it, would keep the old side.
    if (m.table === 'money_accounts' && existing && 'kind' in fields && OWNER_ACCOUNT_KINDS.includes(fields.kind) !== OWNER_ACCOUNT_KINDS.includes(existing.kind))
      return no('account_kind_locked', 'Bank and tontine accounts stay the owner’s: create a new account instead');

    if (op === 'delete') {
      if (m.table === 'farms' && m.row_id === TEMPLATE_FARM_ID) return no('template_farm', 'The template farm can’t be deleted');
      if (needsDeleteReason(m.table) && reasonOf(m).length < 3) return no('reason_required', 'Say why you are deleting this');
    } else {
      // References must point to a row of the same farm. One deleted since is fine:
      // the record stays true to what happened.
      for (const [c, t] of refCols(m.table)) {
        if (!(c in fields) || fields[c] === null) continue;
        const target = state[t].get(fields[c]);
        // The owner's accounts don't exist for a manager or a viewer.
        if (!target || target[TABLES[t].scope] !== farmId || ownersPart(role, t, target, priv) === 'row')
          return no('no_ref', `${label(c)} was not found on this farm`);
      }
      const rowErr =
        def.check?.(merged) ||
        def.roleCheck?.(merged, role) ||
        (op === 'create' && def.createCheck?.(merged)) ||
        (op === 'create' && def.createRefCheck?.(merged, (c) => state[TABLES[m.table].cols[c].ref]?.get(merged[c])));
      if (rowErr) return fromRule(rowErr);
      if (def.siblings) {
        const key = merged[def.siblings.col];
        const others = [...state[m.table].values()].filter((r) => r.id !== m.row_id && !r.deleted && r[def.siblings.col] === key);
        const err = def.siblings.check(merged, others);
        if (err) return fromRule(err);
      }
    }

    if (def.parent && op !== 'delete' && (!def.parent.optional || merged[def.parent.col])) {
      const pt = parentTable(def, merged);
      const parent = pt && state[pt].get(merged[def.parent.col]);
      if (!parent || parent.deleted) return no('no_parent', 'The item this belongs to was not found');
      if (farmOf(pt, parent.id, parent) !== farmId) return no('invalid', 'Farm does not match the item this belongs to');
      if (!can(pt, role, 'read') || ownersPart(role, pt, parent, priv) === 'row' || ownersPart(role, m.table, merged, priv) === 'row') return no('forbidden', 'This belongs to a farm you don’t have access to');
    }
    if (op === 'delete' && m.table === 'farms' && farmsWithPeople.has(m.row_id)) return no('farm_has_people', 'Remove the people of this farm first');
    return { op, merged };
  }

  for (const m of muts) {
    if (already.has(m.id)) {
      applied.push(m.id);
      continue;
    }
    const def = TABLES[m.table];
    const fields = {};
    for (const [k, v] of Object.entries(m.fields)) fields[k] = v === undefined ? null : v;
    const existing = state[m.table].get(m.row_id) || null;

    // A farm moving to another country takes that country's defaults (changeCountry).
    const afterWrite = m.table === 'farms' && existing && !existing.deleted && !existing.is_template && fields.timezone != null ? changeCountry(m.row_id, existing, fields) : null;

    // Created and deleted on the phone before it was ever sent: nothing to store.
    if (!existing && fields.deleted === 1) {
      stmts.push(db.prepare('INSERT INTO applied_mutations (id, applied_at) VALUES (?, ?)').bind(m.id, now));
      applied.push(m.id);
      continue;
    }

    const res = decide(m, existing, fields);
    if (res instanceof Reject) {
      rejected.push({
        id: m.id, reason: res.reason, code: res.code, table: m.table, row_id: m.row_id, row: visibleRow(ctx, m.table, existing, priv), ...(res.details ? { details: res.details } : {}),
      });
      continue;
    }

    if (existing) logChange(m, existing, fields, res.op);
    stmts.push(db.prepare(NEXT_SEQ));
    if (res.op === 'delete') {
      stmts.push(db.prepare(`UPDATE ${m.table} SET deleted = 1, updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(user.id, now, m.row_id));
      if (def.files) goneFiles.push(`att/${m.row_id}`);
      state[m.table].set(m.row_id, { ...existing, deleted: 1 });
      cascade(m.table, m.row_id);
    } else if (existing) {
      const cols = Object.keys(fields).filter((c) => c !== 'deleted');
      const sets = cols.map((c) => `${c} = ?`).join(', ');
      stmts.push(
        db.prepare(`UPDATE ${m.table} SET ${sets}${sets ? ', ' : ''}updated_by = ?, updated_at = ?, seq = ${CUR_SEQ} WHERE id = ?`).bind(
          ...cols.map((c) => fields[c]),
          user.id,
          now,
          m.row_id
        )
      );
      state[m.table].set(m.row_id, { ...res.merged, updated_by: user.id, updated_at: now });
      if (afterWrite) stmts.push(...afterWrite);
    } else {
      const cols = Object.keys(def.cols).filter((c) => res.merged[c] !== undefined);
      // When the server received it, next to when the phone says it was done.
      const received = def.serverCols?.includes('received_at') ? ['received_at'] : [];
      const names = ['id', ...cols, ...received, 'created_by', 'created_at', 'updated_by', 'updated_at'];
      stmts.push(
        db.prepare(`INSERT INTO ${m.table} (${names.join(', ')}, seq) VALUES (${names.map(() => '?').join(', ')}, ${CUR_SEQ})`).bind(
          m.row_id,
          ...cols.map((c) => res.merged[c]),
          ...received.map(() => now),
          user.id,
          clampTs(m.ts, now),
          user.id,
          now
        )
      );
      state[m.table].set(m.row_id, { ...res.merged, deleted: 0, created_by: user.id, updated_by: user.id });
      if (m.table === 'farms') copyTemplate(m.row_id);
    }
    stmts.push(db.prepare('INSERT INTO applied_mutations (id, applied_at) VALUES (?, ?)').bind(m.id, now));
    applied.push(m.id);
    fresh.push({ m, existing });
  }

  if (stmts.length) {
    try {
      await db.batch(stmts); // all-or-nothing transaction
    } catch (err) {
      // A single change the database itself refuses is rejected, so it can't block the
      // phone's queue forever (the phone retries a failed batch in halves until the bad
      // change is alone). Anything else stays a 500 and the phone keeps its changes.
      if (fresh.length !== 1 || !isDataError(err)) throw err;
      console.error('Rejected change', fresh[0].m.id, err);
      const { m, existing } = fresh[0];
      applied.splice(applied.indexOf(m.id), 1);
      rejected.push({ id: m.id, reason: 'The server could not save this change', code: 'server_refused', table: m.table, row_id: m.row_id, row: visibleRow(ctx, m.table, existing, priv) });
      return { status: 200, body: { applied, rejected } };
    }
  }

  // Best effort from here on: the changes are committed, so nothing below may fail the push.
  if (goneFiles.length) await env.FILES.delete(goneFiles).catch((e) => console.error('R2 cleanup failed', e));
  if (Math.random() < 0.02) await db.prepare('DELETE FROM applied_mutations WHERE applied_at < ?').bind(now - APPLIED_TTL_MS).run().catch(() => {});
  return { status: 200, body: { applied, rejected } };
}

// Farms this person receives `table` for: those where their role may read it.
// null = every farm (platform admin). On a farm's own address, only that farm.
function readableFarms(ctx, table) {
  if (ctx.isAdmin) return can(table, 'admin', 'read') ? (ctx.onlyFarm ? [ctx.onlyFarm] : null) : [];
  return [...ctx.roles].filter(([, role]) => visibleTo(table).includes(role) && can(table, role, 'read')).map(([f]) => f);
}

export async function handlePull(url, env, ctx) {
  const since = Math.max(0, parseInt(url.searchParams.get('since'), 10) || 0);
  // First sync: don't send tombstones, the device never had those rows.
  const live = since === 0 ? ' AND deleted = 0' : '';
  const params = (farms) => farms.map((_, i) => `?${i + 3}`).join(',');

  const names = [];
  const stmts = [];
  for (const table of SYNCED_TABLES) {
    const farms = readableFarms(ctx, table);
    if (farms && !farms.length) continue;
    const col = TABLES[table].scope;
    const where = farms ? ` AND ${col} IN (${params(farms)})` : '';
    names.push(table);
    stmts.push(env.DB.prepare(`SELECT * FROM ${table} WHERE seq > ?1${live}${where} ORDER BY seq LIMIT ?2`).bind(since, PULL_PAGE, ...(farms || [])));
  }
  // People: a read-only projection (names for the UI), never secrets or contact details.
  // Everyone receives the names of the people of their farms and of the platform admins.
  const myFarms = [...ctx.roles.keys()];
  names.push('users');
  stmts.push(
    ctx.isAdmin
      ? env.DB.prepare('SELECT id, name, is_admin, active, seq FROM users WHERE seq > ?1 ORDER BY seq LIMIT ?2').bind(since, PULL_PAGE)
      : env.DB.prepare(
          `SELECT id, name, is_admin, active, seq FROM users WHERE seq > ?1 AND (id = ?3 OR is_admin = 1${
            myFarms.length ? ` OR id IN (SELECT user_id FROM farm_members WHERE deleted = 0 AND farm_id IN (${myFarms.map((_, i) => `?${i + 4}`).join(',')}))` : ''
          }) ORDER BY seq LIMIT ?2`
        ).bind(since, PULL_PAGE, ctx.user.id, ...myFarms)
  );
  // The owner's accounts and the records that go through them, on the farms where this
  // person is a manager or a viewer (read in the same snapshot as the rows).
  const restricted = ctx.isAdmin ? [] : [...ctx.roles].filter(([, role]) => !seesOwnerAccounts(role)).map(([f]) => f);
  const privTables = restricted.length ? ['money_accounts', ...OWNER_ACCOUNT_TABLES] : [];
  const inFarms = restricted.map(() => '?').join(',');
  for (const t of privTables)
    stmts.push(
      t === 'money_accounts'
        ? env.DB.prepare(`${OWNER_ACCOUNTS_SQL} AND farm_id IN (${inFarms})`).bind(...restricted)
        : env.DB.prepare(`SELECT id FROM ${t} WHERE farm_id IN (${inFarms}) AND ${TABLES[t].onOwnerAccount.col} IN (${OWNER_ACCOUNTS_SQL})`).bind(...restricted)
    );
  // Read in the same batch (one consistent snapshot): when nothing hit the page limit,
  // every row up to this value has been seen, tombstones skipped on a first sync included.
  stmts.push(env.DB.prepare("SELECT value FROM counters WHERE name = 'seq'"));
  const results = await env.DB.batch(stmts);
  const head = results.pop().results[0].value;
  const priv = { accounts: new Set(), records: new Set() };
  for (const t of privTables.slice().reverse()) {
    const ids = results.pop().results.map((r) => r.id);
    if (t === 'money_accounts') ids.forEach((id) => priv.accounts.add(id));
    else ids.forEach((id) => priv.records.add(`${t}:${id}`));
  }

  // Pagination across tables: only rows up to the smallest "last seq" of any table
  // that hit the page limit are guaranteed complete.
  let cutoff = Infinity;
  const rows = [];
  results.forEach((r, i) => {
    const list = r.results || [];
    if (list.length === PULL_PAGE) cutoff = Math.min(cutoff, list[list.length - 1].seq);
    for (const row of list) {
      const t = names[i];
      const shown = t === 'users' ? row : visibleRow(ctx, t, row, priv);
      if (shown) rows.push({ _t: t, ...shown });
      // A row that became the owner's (a repayment moved to the bank) leaves the phone.
      else if (since > 0 && t !== 'users' && can(t, ctx.roleOn(farmOf(t, row.id, row)), 'read'))
        rows.push({ _t: t, id: row.id, [TABLES[t].scope]: row[TABLES[t].scope], seq: row.seq, deleted: 1 });
    }
  });
  const page = rows.filter((r) => r.seq <= cutoff).sort((a, b) => a.seq - b.seq);
  const hasMore = cutoff !== Infinity;
  const cursor = hasMore ? cutoff : Math.max(head, since);

  const memberships = [...ctx.roles].map(([farm_id, role]) => ({ farm_id, role }));
  const body = { rows: page, cursor, hasMore, user: profile(ctx.user, memberships), scope: ctx.scopeKey };
  if (ctx.payload && ctx.payload.exp - Date.now() < TOKEN_RENEW_BEFORE_MS) body.token = await signToken(ctx.user, env.AUTH_SECRET);
  return body;
}
