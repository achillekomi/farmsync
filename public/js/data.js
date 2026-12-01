// Reads everything the screens need from IndexedDB (never from the network).
import { getAll } from './db.js';
import { pendingRowIds } from './sync.js';
import { currentUser } from './auth.js';
import { t } from './i18n.js';
import { SYNCED_TABLES } from '../shared/tables.js';

const byId = (list) => new Map(list.map((r) => [r.id, r]));
const live = (l) => l.filter((r) => !r.deleted);

// d.rows[table] holds every live row of every synced table; d.byId[table] the same by id
// (deleted catalog rows stay reachable there, so old records still show their names).
export async function loadAll() {
  const [lists, users, pending] = await Promise.all([Promise.all(SYNCED_TABLES.map((tb) => getAll(tb))), getAll('users'), pendingRowIds()]);
  const all = Object.fromEntries(SYNCED_TABLES.map((tb, i) => [tb, lists[i]]));
  const rows = Object.fromEntries(SYNCED_TABLES.map((tb) => [tb, live(all[tb])]));
  const allFarms = rows.farms.sort((a, b) => a.name.localeCompare(b.name));
  return {
    rows,
    byId: Object.fromEntries(SYNCED_TABLES.map((tb) => [tb, byId(all[tb])])),
    // The template farm ("Modèle", admins only) appears in Settings, not in daily work.
    farms: allFarms.filter((f) => !f.is_template),
    allFarms,
    farmMap: byId(all.farms),
    users,
    userMap: byId(users),
    members: rows.farm_members,
    tasks: rows.tasks,
    comments: rows.comments,
    notes: rows.farm_notes,
    attachments: rows.attachments,
    pending,
  };
}

export const userName = (d, id) => (id === currentUser()?.id ? t('common.you') : d.userMap.get(id)?.name || t('common.someone'));

// People who work on a farm (for "Assign to").
export function farmPeople(d, farmId) {
  const ids = new Set(d.members.filter((m) => m.farm_id === farmId).map((m) => m.user_id));
  return d.users.filter((u) => ids.has(u.id) && u.active).sort((a, b) => a.name.localeCompare(b.name));
}

// Oldest first by when it was written; ties (and anything unsent, seq 0) by arrival order.
const seqOf = (r) => r.seq || Number.MAX_SAFE_INTEGER;
export const byCreated = (a, b) => a.created_at - b.created_at || seqOf(a) - seqOf(b);
