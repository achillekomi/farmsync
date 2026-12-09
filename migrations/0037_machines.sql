-- Machines and equipment (shared/machines.js): a sheet for each durable thing of the farm
-- (generator, pump, grinder, motorbike, sprayer, tools, a building…) with its photo, where
-- it is kept and what it cost, and what happens to it: breakdowns and repairs with their
-- cost, services, hours of use and fuel, a loss or a theft, a sale. Its state, its hours,
-- the next service and what it is still worth are computed from those rows.
-- Numbered 0037: 0034-0036 are taken by another branch.

CREATE TABLE machines (
  id                  TEXT PRIMARY KEY,
  farm_id             TEXT NOT NULL,
  name                TEXT NOT NULL,
  kind                TEXT NOT NULL,
  brand_model         TEXT,
  serial              TEXT,
  site_id             TEXT,
  store_id            TEXT,              -- the store (magasin) it is kept in
  species_id          TEXT,              -- the activity its repairs count for
  crop_id             TEXT,
  since_date          TEXT,              -- in use on the farm since
  pumps_water         INTEGER,           -- 1: the pumping runs (fuel_log) are its hours
  fuel                TEXT,              -- petrol or diesel
  l_per_hour          REAL,              -- fuel per hour of use (owner only)
  service_every_hours REAL,
  service_every_days  INTEGER,
  service_what        TEXT,              -- what a service is (oil change, plug, blades…)
  investment_id       TEXT,              -- its purchase in the investments (owner only)
  opening_value       INTEGER,           -- worth when the app started (owner only)
  note                TEXT,
  created_by          TEXT,
  created_at          INTEGER NOT NULL,
  updated_by          TEXT,
  updated_at          INTEGER NOT NULL,
  deleted             INTEGER NOT NULL DEFAULT 0,
  seq                 INTEGER NOT NULL
);
CREATE INDEX idx_machines_seq ON machines (seq);
CREATE INDEX idx_machines_farm_seq ON machines (farm_id, seq);
CREATE INDEX idx_machines_investment ON machines (investment_id);

CREATE TABLE machine_events (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  machine_id  TEXT NOT NULL,
  date        TEXT NOT NULL,
  type        TEXT NOT NULL,
  hours       REAL,                      -- hours of use (a run)
  meter       REAL,                      -- hour meter or kilometres read
  litres      REAL,                      -- fuel put in for this use
  cost        INTEGER,                   -- repair, service or fuel paid
  account_id  TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_machine_events_seq ON machine_events (seq);
CREATE INDEX idx_machine_events_farm_seq ON machine_events (farm_id, seq);
CREATE INDEX idx_machine_events_machine ON machine_events (machine_id);
CREATE INDEX idx_machine_events_account ON machine_events (account_id);
