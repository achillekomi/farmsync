-- Broods: eggs set to hatch, under a hen or in an incubator (shared/tables.js broods).
-- The expected hatch is set_date + the species' gestation_days (incubation for poultry).
CREATE TABLE broods (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  batch_id TEXT,              -- the batch the eggs come from (none: bought eggs)
  species_id TEXT NOT NULL,
  method TEXT NOT NULL,       -- hen | incubator
  set_date TEXT NOT NULL,
  eggs_set INTEGER NOT NULL,
  from_egg_stock INTEGER NOT NULL DEFAULT 0,
  hatch_date TEXT,
  chicks_hatched INTEGER,
  chicks_batch_id TEXT,       -- the batch the chicks started
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX broods_seq ON broods (seq);
CREATE INDEX broods_farm_seq ON broods (farm_id, seq);
CREATE INDEX broods_batch ON broods (batch_id);

-- The turkey in the template catalog (copied into farms created from now on)...
INSERT INTO species (id, farm_id, name, group_name, tracking, gestation_days, target_sale_age_days, target_sale_weight_kg, sale_price_per_kg, breeding_age_days, collar_letter, water_l_per_head, created_at, updated_at, seq)
VALUES ('tpl-sp-turkey', 'farm-template', 'Dinde', 'poultry', 'batch', 28, 168, 6, 2500, NULL, 'D', 0.6, (unixepoch() * 1000), (unixepoch() * 1000), (SELECT value FROM counters WHERE name = 'seq') + 1);

-- ...and in Ferme PAMÂ's catalog, if the farm exists and has no turkey yet.
INSERT INTO species (id, farm_id, name, group_name, tracking, gestation_days, target_sale_age_days, target_sale_weight_kg, sale_price_per_kg, breeding_age_days, collar_letter, water_l_per_head, created_at, updated_at, seq)
SELECT 'a1d5e0c2-7f3b-4c8e-9d21-0b6f4e8a7c15', '8c287dc1-72b2-4808-b63f-9b4456004a83', 'Dinde', 'poultry', 'batch', 28, 168, 6, 2500, NULL, 'D', 0.6, (unixepoch() * 1000), (unixepoch() * 1000), (SELECT value FROM counters WHERE name = 'seq') + 2
WHERE EXISTS (SELECT 1 FROM farms WHERE id = '8c287dc1-72b2-4808-b63f-9b4456004a83')
  AND NOT EXISTS (SELECT 1 FROM species WHERE farm_id = '8c287dc1-72b2-4808-b63f-9b4456004a83' AND name = 'Dinde' AND deleted = 0);

UPDATE counters SET value = value + 2 WHERE name = 'seq';
