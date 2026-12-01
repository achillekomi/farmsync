// The table registry: one definition of every synced table, imported by the Worker
// (validation, permissions, pull filtering) and by the phone (IndexedDB stores,
// indexes, local checks). Adding a business entity = a migration + an entry here + UI.
//
// Entry fields
//   scope        column holding the farm id ('id' for the farms table itself)
//   cols         columns the phone may write, each with its rule (see validate.js)
//   required     columns needed when the row is created
//   defaults     values the server fills on create when the phone sent nothing
//   parent       { table, col } — the row hangs off a parent row of the same farm.
//                { tables, tableCol, col } — polymorphic parent (attachments).
//                cascade: true — deleting the parent deletes this row too.
//   permissions  per role: { read, create, update, delete }, each true, false or 'own'
//                ('own' = only rows this person created). Short form: 'crud', 'cr', 'r'…
//   visibleTo    roles that receive the table at all (default: every role)
//   hiddenColumns per role, columns stripped from what that role receives and can't write
//   money        F CFA columns (non-negative integers unless their rule says otherwise)
//   immutableAfterCreate  columns that can't change once the row exists
//   serverManaged  phones never write this table (managed through online endpoints)
//   serverCols   server-set columns that phones receive but never write
//   indexes      IndexedDB indexes the UI needs
//   files        the table stores file metadata whose bytes live in R2
//
// Roles: 'admin' is platform-wide (every farm). 'owner', 'manager' and 'viewer' are
// held per farm in farm_members, so a person can be owner of one farm and manager
// of another; every check uses the role on the row's farm.

import { R } from './validate.js';

export const ROLES = ['admin', 'owner', 'manager', 'viewer'];
export const FARM_ROLES = ['owner', 'manager', 'viewer'];
export const LANGS = ['fr', 'ee', 'en'];
export const OPS = ['read', 'create', 'update', 'delete'];

export const TABLES = {
  farms: {
    scope: 'id',
    cols: {
      name: R.text(120, { min: 1 }),
      location: R.text(120),
      default_language: R.enum(LANGS),
      timezone: R.enum(['Africa/Lome']),
    },
    required: ['name'],
    defaults: { default_language: 'fr', timezone: 'Africa/Lome' },
    permissions: { admin: 'crud', owner: 'ru', manager: 'r', viewer: 'r' },
  },

  // Who works on which farm, with which role. Phones receive it to show names and
  // roles; it changes only through the online people-management endpoints.
  farm_members: {
    scope: 'farm_id',
    serverManaged: true,
    cols: { user_id: R.id(), farm_id: R.id(), role: R.enum(FARM_ROLES) },
    permissions: { admin: 'r', owner: 'r', manager: 'r', viewer: 'r' },
    indexes: ['farm_id', 'user_id'],
  },

  // Example entity proving the foundation. Will be replaced by the farm's business tables.
  tasks: {
    scope: 'farm_id',
    cols: {
      farm_id: R.id(),
      title: R.text(200, { min: 1 }),
      notes: R.text(5000),
      status: R.enum(['open', 'doing', 'done']),
      priority: R.enum(['low', 'normal', 'high']),
      due_date: R.date(),
      assigned_to: R.id(),
      cost: R.money(), // example of an owner-only column
    },
    required: ['farm_id', 'title'],
    defaults: { status: 'open', priority: 'normal' },
    immutableAfterCreate: ['farm_id'],
    money: ['cost'],
    permissions: { admin: 'crud', owner: 'crud', manager: 'cru', viewer: 'r' },
    hiddenColumns: { manager: ['cost'] },
    indexes: ['farm_id'],
  },

  comments: {
    scope: 'farm_id',
    parent: { table: 'tasks', col: 'task_id', cascade: true },
    cols: { farm_id: R.id(), task_id: R.id(), body: R.text(2000, { min: 1 }) },
    required: ['farm_id', 'task_id', 'body'],
    immutableAfterCreate: ['farm_id', 'task_id'],
    permissions: {
      admin: 'crud',
      owner: { read: true, create: true, update: 'own', delete: true },
      manager: { read: true, create: true, update: 'own', delete: 'own' },
      viewer: 'r',
    },
    indexes: ['farm_id', 'task_id'],
  },

  // Owner-only table: never sent to managers or viewers.
  farm_notes: {
    scope: 'farm_id',
    cols: { farm_id: R.id(), body: R.text(5000, { min: 1 }) },
    required: ['farm_id', 'body'],
    immutableAfterCreate: ['farm_id'],
    permissions: { admin: 'crud', owner: 'crud' },
    visibleTo: ['admin', 'owner'],
    indexes: ['farm_id'],
  },

  // Photo and file metadata. The bytes live in R2 under att/<id>; `uploaded` is set
  // by the server once they arrive. Attachments hang off any record listed in `tables`.
  attachments: {
    scope: 'farm_id',
    files: true,
    parent: { tables: ['tasks'], tableCol: 'parent_table', col: 'parent_id', cascade: true },
    cols: {
      farm_id: R.id(),
      parent_table: R.enum(['tasks']),
      parent_id: R.id(),
      name: R.text(200, { min: 1 }),
      mime: R.text(100, { min: 1 }),
      size: R.int(1, 10 * 1024 * 1024),
      width: R.int(0, 20000),
      height: R.int(0, 20000),
    },
    required: ['farm_id', 'parent_table', 'parent_id', 'name', 'mime', 'size'],
    // The stored bytes are checked against these details, so they never change.
    immutableAfterCreate: ['farm_id', 'parent_table', 'parent_id', 'name', 'mime', 'size', 'width', 'height'],
    serverCols: ['uploaded'],
    permissions: {
      admin: { read: true, create: true, update: false, delete: true },
      owner: { read: true, create: true, update: false, delete: true },
      manager: { read: true, create: true, update: false, delete: 'own' },
      viewer: 'r',
    },
    indexes: ['farm_id', 'parent_id'],
  },
};

// ---------- helpers (used by server and phone) ----------

const LETTER = { c: 'create', r: 'read', u: 'update', d: 'delete' };

function expand(p) {
  if (typeof p === 'string') {
    const out = { read: false, create: false, update: false, delete: false };
    for (const ch of p) out[LETTER[ch]] = true;
    return out;
  }
  return { read: false, create: false, update: false, delete: false, ...(p || {}) };
}

// true, false or 'own' for this role, operation and table.
export function can(table, role, op) {
  const def = TABLES[table];
  if (!def || !role) return false;
  if (!visibleTo(table).includes(role)) return false;
  return expand(def.permissions[role])[op];
}

export const visibleTo = (table) => TABLES[table].visibleTo || ROLES;
export const hiddenFor = (table, role) => TABLES[table].hiddenColumns?.[role] || [];
export const colNames = (table) => Object.keys(TABLES[table].cols);
export const SYNCED_TABLES = Object.keys(TABLES);

// Children whose parent is `table` (for cascading deletes).
export function childrenOf(table) {
  return SYNCED_TABLES.filter((t) => {
    const p = TABLES[t].parent;
    return p && p.cascade && (p.table === table || p.tables?.includes(table));
  });
}

// Sanity checks on the registry itself, run by the server tests.
export function registryErrors() {
  const errs = [];
  for (const [name, def] of Object.entries(TABLES)) {
    if (!def.scope) errs.push(`${name}: missing scope`);
    if (def.scope !== 'id' && !def.cols[def.scope]) errs.push(`${name}: scope column not in cols`);
    for (const r of def.required || []) if (!def.cols[r]) errs.push(`${name}: required ${r} not in cols`);
    for (const c of def.money || []) if (def.cols[c]?.type !== 'money') errs.push(`${name}: money ${c} is not a money column`);
    for (const c of def.immutableAfterCreate || []) if (!def.cols[c]) errs.push(`${name}: immutable ${c} not in cols`);
    for (const role of Object.keys(def.permissions)) if (!ROLES.includes(role)) errs.push(`${name}: unknown role ${role}`);
    for (const [role, cols] of Object.entries(def.hiddenColumns || {}))
      for (const c of cols) if (!def.cols[c]) errs.push(`${name}: hidden ${c} for ${role} not in cols`);
    if (def.parent?.table && !TABLES[def.parent.table]) errs.push(`${name}: unknown parent ${def.parent.table}`);
    if (def.parent && !def.cols[def.parent.col]) errs.push(`${name}: parent column not in cols`);
    for (const c of Object.keys(def.cols))
      if (['id', 'seq', 'deleted', 'created_by', 'created_at', 'updated_by', 'updated_at'].includes(c)) errs.push(`${name}: ${c} is server-managed`);
  }
  return errs;
}
