-- Farm settings, catalogs (reference data copied from the template farm), error
-- reports and the change history.
--
-- Same row conventions as 0001 (UUID id, global seq, soft delete, audit columns,
-- scope column indexed with seq). Allowed values are checked by the shared registry
-- (shared/tables.js), not by CHECK constraints: lists such as the record types an
-- error report can point to grow with each business table, and SQLite can't change
-- a CHECK without rebuilding the table.

-- ---------- farm settings ----------
ALTER TABLE farms ADD COLUMN area_ha REAL;
ALTER TABLE farms ADD COLUMN owner_name TEXT;
ALTER TABLE farms ADD COLUMN manager_name TEXT;
ALTER TABLE farms ADD COLUMN water_source TEXT;
ALTER TABLE farms ADD COLUMN pump_type TEXT;
ALTER TABLE farms ADD COLUMN tank_count INTEGER;
ALTER TABLE farms ADD COLUMN tank_capacity_l INTEGER;
ALTER TABLE farms ADD COLUMN livestock_water_share REAL;
ALTER TABLE farms ADD COLUMN cash_alert_threshold INTEGER;
ALTER TABLE farms ADD COLUMN fuel_alert_threshold_l REAL;
ALTER TABLE farms ADD COLUMN usage_alert_ratio REAL;
ALTER TABLE farms ADD COLUMN laying_alert_threshold REAL;
ALTER TABLE farms ADD COLUMN egg_weight_kg REAL;
ALTER TABLE farms ADD COLUMN report_recipients TEXT;
ALTER TABLE farms ADD COLUMN module_layers INTEGER NOT NULL DEFAULT 0;
ALTER TABLE farms ADD COLUMN module_crops INTEGER NOT NULL DEFAULT 1;
-- The "Modèle" farm (id 'farm-template', see 0003): admins only, never given to anyone.
ALTER TABLE farms ADD COLUMN is_template INTEGER NOT NULL DEFAULT 0;

-- ---------- catalogs, error reports, history ----------
CREATE TABLE money_accounts (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  kind        TEXT NOT NULL DEFAULT 'cash',
  opening_balance INTEGER DEFAULT 0,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_money_accounts_seq ON money_accounts (seq);
CREATE INDEX idx_money_accounts_farm_seq ON money_accounts (farm_id, seq);

CREATE TABLE categories (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  direction   TEXT NOT NULL DEFAULT 'both',
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_categories_seq ON categories (seq);
CREATE INDEX idx_categories_farm_seq ON categories (farm_id, seq);

CREATE TABLE units (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  kg_equivalent REAL,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_units_seq ON units (seq);
CREATE INDEX idx_units_farm_seq ON units (farm_id, seq);

CREATE TABLE items (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  type        TEXT NOT NULL,
  usual_unit_id TEXT,
  reference_price INTEGER,
  stock_alert_threshold REAL,
  ingredient  TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_items_seq ON items (seq);
CREATE INDEX idx_items_farm_seq ON items (farm_id, seq);

CREATE TABLE species (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  group_name  TEXT NOT NULL,
  tracking    TEXT NOT NULL DEFAULT 'batch',
  gestation_days INTEGER,
  target_sale_age_days INTEGER,
  target_sale_weight_kg REAL,
  sale_price_per_kg INTEGER,
  breeding_age_days INTEGER,
  collar_letter TEXT,
  water_l_per_head REAL,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_species_seq ON species (seq);
CREATE INDEX idx_species_farm_seq ON species (farm_id, seq);

CREATE TABLE crops (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  days_to_first_harvest INTEGER,
  harvest_unit_id TEXT,
  irrigated   INTEGER DEFAULT 0,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_crops_seq ON crops (seq);
CREATE INDEX idx_crops_farm_seq ON crops (farm_id, seq);

CREATE TABLE plots (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  kind        TEXT,
  area_m2     REAL,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_plots_seq ON plots (seq);
CREATE INDEX idx_plots_farm_seq ON plots (farm_id, seq);

CREATE TABLE rations (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  species_id  TEXT NOT NULL,
  stage       TEXT NOT NULL,
  day_from    INTEGER NOT NULL,
  day_to      INTEGER NOT NULL,
  grams_per_day REAL,
  feed_id     TEXT,
  weight_start_kg REAL,
  weight_end_kg REAL,
  source      TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_rations_seq ON rations (seq);
CREATE INDEX idx_rations_farm_seq ON rations (farm_id, seq);
CREATE INDEX idx_rations_species_id ON rations (species_id);

CREATE TABLE feed_formulas (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  feed_id     TEXT NOT NULL,
  for_whom    TEXT,
  made_or_bought TEXT NOT NULL DEFAULT 'made',
  pct_maize   REAL,
  pct_bran    REAL,
  pct_soy_cake REAL,
  pct_cotton_peanut_cake REAL,
  pct_palm_kernel_cake REAL,
  pct_fish_meal REAL,
  pct_shell_limestone REAL,
  pct_dicalcium_phosphate REAL,
  pct_salt    REAL,
  pct_premix  REAL,
  bag_price   INTEGER,
  instructions TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_feed_formulas_seq ON feed_formulas (seq);
CREATE INDEX idx_feed_formulas_farm_seq ON feed_formulas (farm_id, seq);

CREATE TABLE health_plan (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  species_id  TEXT NOT NULL,
  intervention TEXT NOT NULL,
  product_id  TEXT,
  age_days    INTEGER NOT NULL,
  repeat_every_days INTEGER,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_health_plan_seq ON health_plan (seq);
CREATE INDEX idx_health_plan_farm_seq ON health_plan (farm_id, seq);
CREATE INDEX idx_health_plan_species_id ON health_plan (species_id);

CREATE TABLE diseases (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  alert       INTEGER DEFAULT 0,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_diseases_seq ON diseases (seq);
CREATE INDEX idx_diseases_farm_seq ON diseases (farm_id, seq);

CREATE TABLE collar_colours (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_collar_colours_seq ON collar_colours (seq);
CREATE INDEX idx_collar_colours_farm_seq ON collar_colours (farm_id, seq);

CREATE TABLE workers (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  role        TEXT NOT NULL DEFAULT 'worker',
  pay_type    TEXT NOT NULL DEFAULT 'daily',
  daily_rate  INTEGER,
  opening_amount_due INTEGER DEFAULT 0,
  phone       TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_workers_seq ON workers (seq);
CREATE INDEX idx_workers_farm_seq ON workers (farm_id, seq);

CREATE TABLE customers (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  phone       TEXT,
  opening_credit INTEGER DEFAULT 0,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_customers_seq ON customers (seq);
CREATE INDEX idx_customers_farm_seq ON customers (farm_id, seq);

CREATE TABLE suppliers (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  phone       TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_suppliers_seq ON suppliers (seq);
CREATE INDEX idx_suppliers_farm_seq ON suppliers (farm_id, seq);

CREATE TABLE correction_requests (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  record_table TEXT NOT NULL,
  record_id   TEXT NOT NULL,
  message     TEXT NOT NULL,
  proposed_value TEXT,
  status      TEXT NOT NULL DEFAULT 'open',
  answer      TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_correction_requests_seq ON correction_requests (seq);
CREATE INDEX idx_correction_requests_farm_seq ON correction_requests (farm_id, seq);
CREATE INDEX idx_correction_requests_record_id ON correction_requests (record_id);

CREATE TABLE change_log (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  table_name  TEXT NOT NULL,
  row_id      TEXT NOT NULL,
  op          TEXT NOT NULL,
  changes     TEXT,
  reason      TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_change_log_seq ON change_log (seq);
CREATE INDEX idx_change_log_farm_seq ON change_log (farm_id, seq);
CREATE INDEX idx_change_log_row_id ON change_log (row_id);

