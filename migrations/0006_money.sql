-- Money: sales, repayments, cash entries, and the owner's own expenses, fixed charges
-- and investments (those three never reach a manager's phone). Same row conventions as
-- the earlier migrations; allowed values are checked by the shared registry
-- (shared/tables.js). Balances, credits and what is left to pay are computed from these
-- rows (shared/money.js), never stored.

CREATE TABLE sales (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  customer_id TEXT,
  item_id     TEXT NOT NULL,
  quantity    REAL NOT NULL,
  unit_id     TEXT,
  unit_price  INTEGER NOT NULL,
  paid_now    INTEGER NOT NULL,
  account_id  TEXT,
  sms_reference TEXT,
  batch_id    TEXT,
  animal_id   TEXT,
  quantity_heads INTEGER,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_sales_seq ON sales (seq);
CREATE INDEX idx_sales_farm_seq ON sales (farm_id, seq);
CREATE INDEX idx_sales_customer ON sales (customer_id);
CREATE INDEX idx_sales_batch ON sales (batch_id);
CREATE INDEX idx_sales_animal ON sales (animal_id);

CREATE TABLE repayments (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  customer_id TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  account_id  TEXT NOT NULL,
  sms_reference TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_repayments_seq ON repayments (seq);
CREATE INDEX idx_repayments_farm_seq ON repayments (farm_id, seq);
CREATE INDEX idx_repayments_customer ON repayments (customer_id);

CREATE TABLE cash_entries (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  account_id  TEXT NOT NULL,
  direction   TEXT NOT NULL,
  category_id TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  species_id  TEXT,
  crop_id     TEXT,
  reference   TEXT,
  fixed_charge_id TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_cash_entries_seq ON cash_entries (seq);
CREATE INDEX idx_cash_entries_farm_seq ON cash_entries (farm_id, seq);
CREATE INDEX idx_cash_entries_account ON cash_entries (account_id);
CREATE INDEX idx_cash_entries_fixed_charge ON cash_entries (fixed_charge_id);

CREATE TABLE owner_expenses (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  category_id TEXT NOT NULL,
  amount      INTEGER NOT NULL,
  species_id  TEXT,
  crop_id     TEXT,
  fixed_charge_id TEXT,
  reference   TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_owner_expenses_seq ON owner_expenses (seq);
CREATE INDEX idx_owner_expenses_farm_seq ON owner_expenses (farm_id, seq);
CREATE INDEX idx_owner_expenses_fixed_charge ON owner_expenses (fixed_charge_id);

CREATE TABLE fixed_charges (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  name        TEXT NOT NULL,
  worker_id   TEXT,
  amount_per_month INTEGER NOT NULL,
  payment_day INTEGER NOT NULL,
  species_id  TEXT,
  crop_id     TEXT,
  start_date  TEXT NOT NULL,
  end_date    TEXT,
  usual_account_id TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_fixed_charges_seq ON fixed_charges (seq);
CREATE INDEX idx_fixed_charges_farm_seq ON fixed_charges (farm_id, seq);

CREATE TABLE investments (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  what        TEXT NOT NULL,
  type        TEXT NOT NULL,
  species_id  TEXT,
  crop_id     TEXT,
  amount      INTEGER NOT NULL,
  account_id  TEXT,
  useful_life_years INTEGER,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_investments_seq ON investments (seq);
CREATE INDEX idx_investments_farm_seq ON investments (farm_id, seq);
