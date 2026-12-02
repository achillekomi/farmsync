-- Crops, rain, water pumping and fuel, staff attendance and pay. Same row conventions
-- as the earlier migrations; allowed values are checked by the shared registry
-- (shared/tables.js). Harvested quantities, fuel left, rain since sowing and wages due
-- are computed from these rows (shared/fieldwork.js), never stored.

CREATE TABLE crop_cycles (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  code        TEXT NOT NULL,
  plot_id     TEXT,
  crop_id     TEXT NOT NULL,
  sowing_date TEXT NOT NULL,
  area_m2     REAL,
  beds        INTEGER,
  status      TEXT NOT NULL,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_crop_cycles_seq ON crop_cycles (seq);
CREATE INDEX idx_crop_cycles_farm_seq ON crop_cycles (farm_id, seq);
CREATE INDEX idx_crop_cycles_crop ON crop_cycles (crop_id);

CREATE TABLE harvests (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  cycle_id    TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  quantity    REAL NOT NULL,
  unit_id     TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_harvests_seq ON harvests (seq);
CREATE INDEX idx_harvests_farm_seq ON harvests (farm_id, seq);
CREATE INDEX idx_harvests_cycle ON harvests (cycle_id);
CREATE INDEX idx_harvests_item ON harvests (item_id);

CREATE TABLE rainfall (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  strength    TEXT NOT NULL,
  mm          REAL,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_rainfall_seq ON rainfall (seq);
CREATE INDEX idx_rainfall_farm_seq ON rainfall (farm_id, seq);

CREATE TABLE fuel_log (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  operation   TEXT NOT NULL,
  litres      REAL,
  purchase_cost INTEGER,
  account_id  TEXT,
  pumping_hours REAL,
  tanks_filled INTEGER,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_fuel_log_seq ON fuel_log (seq);
CREATE INDEX idx_fuel_log_farm_seq ON fuel_log (farm_id, seq);
CREATE INDEX idx_fuel_log_account ON fuel_log (account_id);

CREATE TABLE attendance (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  worker_id   TEXT NOT NULL,
  days        REAL NOT NULL,
  task        TEXT,
  species_id  TEXT,
  crop_id     TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_attendance_seq ON attendance (seq);
CREATE INDEX idx_attendance_farm_seq ON attendance (farm_id, seq);
CREATE INDEX idx_attendance_worker ON attendance (worker_id);

CREATE TABLE payments (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  worker_id   TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  account_id  TEXT NOT NULL,
  advance     INTEGER,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_payments_seq ON payments (seq);
CREATE INDEX idx_payments_farm_seq ON payments (farm_id, seq);
CREATE INDEX idx_payments_worker ON payments (worker_id);
CREATE INDEX idx_payments_account ON payments (account_id);
