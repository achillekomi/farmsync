-- What the farm owes the owner (shared/money.js ownerAdvances): everything he paid
-- himself and the money he brought in, less "Retrait du propriétaire". Computed, never
-- stored; only the payments he leaves out (not to be paid back) are kept here.
CREATE TABLE owner_waivers (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  source_table TEXT NOT NULL,  -- owner_expenses, cash_entries, animals…
  source_id TEXT NOT NULL,     -- the payment left out
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX owner_waivers_seq ON owner_waivers (seq);
CREATE INDEX owner_waivers_farm_seq ON owner_waivers (farm_id, seq);
CREATE INDEX owner_waivers_source ON owner_waivers (source_id);
