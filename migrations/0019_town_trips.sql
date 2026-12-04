-- Products taken out of the farm's stock to be sold in town by the owner (eggs, mostly):
-- the trays that left, then what came back unsold and what broke on the way. The sales
-- made in town point to their trip (sales.trip_id). See shared/tables.js town_trips.
CREATE TABLE town_trips (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  date TEXT NOT NULL,          -- the day it left the farm
  item_id TEXT NOT NULL,
  quantity REAL NOT NULL,      -- in unit_id (trays for eggs)
  unit_id TEXT,
  back_date TEXT,              -- empty while the trip is open
  returned REAL,               -- unsold, back into the stock
  broken REAL,                 -- lost on the way
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX town_trips_seq ON town_trips (seq);
CREATE INDEX town_trips_farm_seq ON town_trips (farm_id, seq);
CREATE INDEX town_trips_item ON town_trips (item_id);

ALTER TABLE sales ADD COLUMN trip_id TEXT;
CREATE INDEX sales_trip ON sales (trip_id);

-- The transport of a trip (fuel, taxi-moto, tolls…): expenses that point to it, paid
-- from an account or from the owner's pocket. They count as spending as usual.
ALTER TABLE cash_entries ADD COLUMN trip_id TEXT;
ALTER TABLE owner_expenses ADD COLUMN trip_id TEXT;
CREATE INDEX cash_entries_trip ON cash_entries (trip_id);
CREATE INDEX owner_expenses_trip ON owner_expenses (trip_id);
