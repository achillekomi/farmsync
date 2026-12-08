-- Sale prices (shared/prices.js). The owner sets a reference price per product and per
-- unit (a bag of maize, a bunch of plantain…); until he does, the reference is what the
-- farm sold it for lately, or what was seen at the market. Prices seen at the market are
-- noted by the owner or the manager (approximate) and give a curve by month with advice
-- to sell now or keep. A sale under the reference carries the manager's reason, and a
-- sale of a harvest can say which store (magasin, grenier) it came out of.
CREATE TABLE item_prices (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  item_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  price INTEGER NOT NULL,      -- F CFA for one unit
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX item_prices_seq ON item_prices (seq);
CREATE INDEX item_prices_farm_seq ON item_prices (farm_id, seq);
CREATE INDEX item_prices_item ON item_prices (item_id);

CREATE TABLE market_prices (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  date TEXT NOT NULL,
  item_id TEXT NOT NULL,
  unit_id TEXT NOT NULL,
  price INTEGER NOT NULL,      -- F CFA for one unit, as seen (approximate)
  place TEXT,                  -- the market (Badja, Tsévié, Lomé…)
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX market_prices_seq ON market_prices (seq);
CREATE INDEX market_prices_farm_seq ON market_prices (farm_id, seq);
CREATE INDEX market_prices_item ON market_prices (item_id);

ALTER TABLE sales ADD COLUMN store_id TEXT;
ALTER TABLE sales ADD COLUMN low_price_reason TEXT;
CREATE INDEX idx_sales_store ON sales (store_id);
