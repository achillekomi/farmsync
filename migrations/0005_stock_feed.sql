-- Stock and feed control: the stock ledger, feed made on the farm, and the owner's
-- numbered bags. Same row conventions as the earlier migrations; allowed values are
-- checked by the shared registry (shared/tables.js). Stock levels and bag contents
-- are never stored: they are computed from these rows (shared/stock.js).

CREATE TABLE stock_movements (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  type        TEXT NOT NULL,
  item_id     TEXT NOT NULL,
  quantity    REAL NOT NULL,
  unit_id     TEXT,
  total_cost  INTEGER,
  supplier_id TEXT,
  batch_id    TEXT,
  animal_id   TEXT,
  feed_batch_id TEXT,
  bag_number  INTEGER,
  captured_at INTEGER,
  gps_lat     REAL,
  gps_lng     REAL,
  gps_accuracy REAL,
  note        TEXT,
  received_at INTEGER,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_stock_movements_seq ON stock_movements (seq);
CREATE INDEX idx_stock_movements_farm_seq ON stock_movements (farm_id, seq);
CREATE INDEX idx_stock_movements_item ON stock_movements (item_id);
CREATE INDEX idx_stock_movements_batch ON stock_movements (batch_id);
CREATE INDEX idx_stock_movements_animal ON stock_movements (animal_id);
CREATE INDEX idx_stock_movements_feed_batch ON stock_movements (feed_batch_id);

CREATE TABLE feed_batches_made (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  feed_id     TEXT NOT NULL,
  formula_id  TEXT,
  quantity_kg REAL NOT NULL,
  total_cost  INTEGER,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_feed_batches_made_seq ON feed_batches_made (seq);
CREATE INDEX idx_feed_batches_made_farm_seq ON feed_batches_made (farm_id, seq);

CREATE TABLE feed_bags (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  handover_date TEXT NOT NULL,
  bag_number  INTEGER NOT NULL,
  feed_id     TEXT NOT NULL,
  weight_kg   REAL NOT NULL DEFAULT 50,
  handed_over_by TEXT,
  state       TEXT,
  check_date  TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_feed_bags_seq ON feed_bags (seq);
CREATE INDEX idx_feed_bags_farm_seq ON feed_bags (farm_id, seq);

-- Which photo of a feed exit this is: the bag on the scale or the feeders.
ALTER TABLE attachments ADD COLUMN kind TEXT;
