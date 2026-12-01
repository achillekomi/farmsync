// Reads everything the screens need from IndexedDB (never from the network).
import { getAll } from './db.js';
import { pendingRowIds } from './sync.js';
import { currentUser } from './auth.js';
import { t } from './i18n.js';

const byId = (list) => new Map(list.map((r) => [r.id, r]));

export async function loadAll() {
  const [farms, users, members, tasks, comments, notes, attachments, pending] = await Promise.all([
    getAll('farms'),
    getAll('users'),
    getAll('farm_members'),
    getAll('tasks'),
    getAll('comments'),
    getAll('farm_notes'),
    getAll('attachments'),
    pendingRowIds(),
  ]);
  const live = (l) => l.filter((r) => !r.deleted);
  return {
    farms: live(farms).sort((a, b) => a.name.localeCompare(b.name)),
    farmMap: byId(farms),
    users,
    userMap: byId(users),
    members: live(members),
    tasks: live(tasks),
    comments: live(comments),
    notes: live(notes),
    attachments: live(attachments),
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
