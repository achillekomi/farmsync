-- Vaccines, care and the vet: every cost counted once, in the batch's cost, the species'
-- margin, the account it was paid from and the accountant's journal (shared/report.js,
-- shared/money.js, shared/accounting.js).

-- The money paid for a care (vaccine, deworming, illness…) leaves an account.
ALTER TABLE livestock_events ADD COLUMN account_id TEXT;
CREATE INDEX livestock_events_account ON livestock_events (account_id);

-- A product bought into the stock can be paid from an account (feed and health products
-- then count as a cost when they are used, at their average price). An exit made by a
-- care points to it.
ALTER TABLE stock_movements ADD COLUMN account_id TEXT;
ALTER TABLE stock_movements ADD COLUMN event_id TEXT;
CREATE INDEX stock_movements_account ON stock_movements (account_id);
CREATE INDEX stock_movements_event ON stock_movements (event_id);

-- An expense of the cash book can be for one batch or one animal.
ALTER TABLE cash_entries ADD COLUMN batch_id TEXT;
ALTER TABLE cash_entries ADD COLUMN animal_id TEXT;
CREATE INDEX cash_entries_batch ON cash_entries (batch_id);
CREATE INDEX cash_entries_animal ON cash_entries (animal_id);

-- A visit of the vet: who came, for what, what he found and prescribed, his fee.
CREATE TABLE vet_visits (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  date TEXT NOT NULL,
  vet_name TEXT NOT NULL,
  vet_phone TEXT,
  batch_id TEXT,               -- the batch seen, or
  animal_id TEXT,              -- the animal seen, or
  species_id TEXT,             -- the species seen (several batches), or nothing (the farm)
  reason TEXT,                 -- why he came
  diagnosis TEXT,
  prescription TEXT,
  fee INTEGER,                 -- F CFA, paid from account_id
  account_id TEXT,
  next_visit TEXT,
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX vet_visits_seq ON vet_visits (seq);
CREATE INDEX vet_visits_farm_seq ON vet_visits (farm_id, seq);
CREATE INDEX vet_visits_batch ON vet_visits (batch_id);
CREATE INDEX vet_visits_animal ON vet_visits (animal_id);
CREATE INDEX vet_visits_account ON vet_visits (account_id);
