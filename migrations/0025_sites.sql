-- Sites and housings (logements): farm → sites (zones inside the farm) → housings
-- (henhouses, pens…) → batches and animals. Decided with the owner on 2026-12-06.
-- Every farm gets a « Site principal » holding all its plots, so nothing is lost; the
-- owner renames it and adds the other sites in Settings.

-- ---------- sites (a catalog, copied from the template like the others) ----------
CREATE TABLE sites (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  name TEXT NOT NULL,
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX idx_sites_seq ON sites (seq);
CREATE INDEX idx_sites_farm_seq ON sites (farm_id, seq);

-- ---------- a plot belongs to a site; a housing has a capacity in heads ----------
ALTER TABLE plots ADD COLUMN site_id TEXT;
ALTER TABLE plots ADD COLUMN capacity_heads INTEGER;

-- ---------- an animal is placed in a housing, and changes housing ----------
ALTER TABLE animals ADD COLUMN plot_id TEXT;

CREATE TABLE animal_moves (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  animal_id TEXT NOT NULL,
  date TEXT NOT NULL,
  to_plot_id TEXT NOT NULL,
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX idx_animal_moves_seq ON animal_moves (seq);
CREATE INDEX idx_animal_moves_farm_seq ON animal_moves (farm_id, seq);
CREATE INDEX idx_animal_moves_animal ON animal_moves (animal_id);

-- ---------- one « Site principal » per farm (the template too) ----------
INSERT INTO sites (id, farm_id, name, created_at, updated_at, seq)
SELECT 'site-main-' || f.id, f.id, 'Site principal', (unixepoch() * 1000), (unixepoch() * 1000),
  (SELECT value FROM counters WHERE name = 'seq') + ROW_NUMBER() OVER (ORDER BY f.seq)
FROM farms f WHERE f.deleted = 0;
UPDATE counters SET value = MAX(value, (SELECT COALESCE(MAX(seq), 0) FROM sites)) WHERE name = 'seq';

-- ---------- every plot goes into its farm's site; known housings get their kind ----------
-- A new seq for each plot, so every phone receives the change at its next sync.
UPDATE plots SET
  site_id = 'site-main-' || plots.farm_id,
  kind = CASE
    WHEN plots.kind IS NOT NULL AND plots.kind NOT IN ('building', 'pen') THEN plots.kind
    WHEN lower(plots.name) LIKE 'poulailler%' THEN 'henhouse'
    WHEN lower(plots.name) LIKE 'porcherie%' THEN 'pigsty'
    WHEN lower(plots.name) LIKE 'bergerie%' OR lower(plots.name) LIKE 'chèvrerie%' THEN 'sheepfold'
    WHEN lower(plots.name) LIKE 'clapier%' THEN 'rabbitry'
    ELSE plots.kind
  END,
  updated_at = (unixepoch() * 1000),
  seq = n.s
FROM (
  SELECT id, (SELECT value FROM counters WHERE name = 'seq') + ROW_NUMBER() OVER (ORDER BY seq) AS s
  FROM plots WHERE deleted = 0 AND EXISTS (SELECT 1 FROM sites s WHERE s.id = 'site-main-' || plots.farm_id)
) AS n
WHERE plots.id = n.id;
UPDATE counters SET value = MAX(value, (SELECT COALESCE(MAX(seq), 0) FROM plots)) WHERE name = 'seq';

-- ---------- animals whose « case » text names a housing are placed in it ----------
UPDATE animals SET
  plot_id = n.plot_id,
  updated_at = (unixepoch() * 1000),
  seq = n.s
FROM (
  SELECT a.id, (SELECT p.id FROM plots p WHERE p.farm_id = a.farm_id AND p.deleted = 0 AND lower(trim(p.name)) = lower(trim(a.pen)) LIMIT 1) AS plot_id,
    (SELECT value FROM counters WHERE name = 'seq') + ROW_NUMBER() OVER (ORDER BY a.seq) AS s
  FROM animals a
  WHERE a.deleted = 0 AND a.plot_id IS NULL AND a.pen IS NOT NULL
    AND EXISTS (SELECT 1 FROM plots p WHERE p.farm_id = a.farm_id AND p.deleted = 0 AND lower(trim(p.name)) = lower(trim(a.pen)))
) AS n
WHERE animals.id = n.id;
UPDATE counters SET value = MAX(value, (SELECT COALESCE(MAX(seq), 0) FROM animals)) WHERE name = 'seq';
