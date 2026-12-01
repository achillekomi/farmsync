-- Livestock: batches, animals, their events, the owner's control weighings, matings,
-- couple checks and egg collections. Same row conventions as 0001 and 0002; allowed
-- values are checked by the shared registry (shared/tables.js).
--
-- The example tasks, comments and farm notes of the foundation are removed (decided
-- with the owner on 2026-12-01). Error reports and photos that pointed to a task are
-- deleted with a new seq, so every phone drops them at its next sync.

CREATE TABLE batches (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  code        TEXT NOT NULL,
  species_id  TEXT NOT NULL,
  plot_id     TEXT,
  arrival_date TEXT NOT NULL,
  age_at_arrival_days INTEGER DEFAULT 0,
  initial_headcount INTEGER NOT NULL,
  purchase_cost INTEGER,
  status      TEXT NOT NULL DEFAULT 'active',
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_batches_seq ON batches (seq);
CREATE INDEX idx_batches_farm_seq ON batches (farm_id, seq);

CREATE TABLE animals (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  tag         TEXT NOT NULL,
  species_id  TEXT NOT NULL,
  sex         TEXT NOT NULL,
  birth_date  TEXT,
  mother_id   TEXT,
  father_id   TEXT,
  origin      TEXT NOT NULL DEFAULT 'born_here',
  line_colour_id TEXT,
  pen         TEXT,
  status      TEXT NOT NULL DEFAULT 'present',
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_animals_seq ON animals (seq);
CREATE INDEX idx_animals_farm_seq ON animals (farm_id, seq);
CREATE INDEX idx_animals_mother_id ON animals (mother_id);

CREATE TABLE livestock_events (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  batch_id    TEXT,
  animal_id   TEXT,
  date        TEXT NOT NULL,
  type        TEXT NOT NULL,
  count       INTEGER,
  average_weight_kg REAL,
  health_plan_id TEXT,
  product_id  TEXT,
  cost        INTEGER,
  disease_id  TEXT,
  symptoms    TEXT,
  withdrawal_until TEXT,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_livestock_events_seq ON livestock_events (seq);
CREATE INDEX idx_livestock_events_farm_seq ON livestock_events (farm_id, seq);
CREATE INDEX idx_livestock_events_batch_id ON livestock_events (batch_id);
CREATE INDEX idx_livestock_events_animal_id ON livestock_events (animal_id);

CREATE TABLE control_weighings (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  batch_id    TEXT,
  animal_id   TEXT,
  date        TEXT NOT NULL,
  sample_count INTEGER,
  average_weight_kg REAL NOT NULL,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_control_weighings_seq ON control_weighings (seq);
CREATE INDEX idx_control_weighings_farm_seq ON control_weighings (farm_id, seq);
CREATE INDEX idx_control_weighings_batch_id ON control_weighings (batch_id);
CREATE INDEX idx_control_weighings_animal_id ON control_weighings (animal_id);

CREATE TABLE matings (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  female_id   TEXT NOT NULL,
  male_id     TEXT NOT NULL,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_matings_seq ON matings (seq);
CREATE INDEX idx_matings_farm_seq ON matings (farm_id, seq);
CREATE INDEX idx_matings_female_id ON matings (female_id);

CREATE TABLE couple_checks (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  female_id   TEXT NOT NULL,
  male_id     TEXT NOT NULL,
  result      TEXT NOT NULL,
  problem     TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_couple_checks_seq ON couple_checks (seq);
CREATE INDEX idx_couple_checks_farm_seq ON couple_checks (farm_id, seq);

CREATE TABLE egg_collections (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  batch_id    TEXT NOT NULL,
  date        TEXT NOT NULL,
  eggs_collected INTEGER NOT NULL,
  eggs_broken INTEGER DEFAULT 0,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_egg_collections_seq ON egg_collections (seq);
CREATE INDEX idx_egg_collections_farm_seq ON egg_collections (farm_id, seq);
CREATE INDEX idx_egg_collections_batch_id ON egg_collections (batch_id);


-- ---------- remove the example entities ----------
UPDATE correction_requests SET deleted = 1, updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000, seq = n.s
FROM (
  SELECT id, (SELECT value FROM counters WHERE name = 'seq') + ROW_NUMBER() OVER (ORDER BY seq) AS s
  FROM correction_requests WHERE record_table = 'tasks' AND deleted = 0
) AS n
WHERE correction_requests.id = n.id;
UPDATE counters SET value = MAX(value, (SELECT COALESCE(MAX(seq), 0) FROM correction_requests)) WHERE name = 'seq';

UPDATE attachments SET deleted = 1, updated_at = CAST(strftime('%s', 'now') AS INTEGER) * 1000, seq = n.s
FROM (
  SELECT id, (SELECT value FROM counters WHERE name = 'seq') + ROW_NUMBER() OVER (ORDER BY seq) AS s
  FROM attachments WHERE deleted = 0 AND (parent_table = 'tasks' OR parent_id IN (SELECT id FROM correction_requests WHERE record_table = 'tasks'))
) AS n
WHERE attachments.id = n.id;
UPDATE counters SET value = MAX(value, (SELECT COALESCE(MAX(seq), 0) FROM attachments)) WHERE name = 'seq';

DROP TABLE comments;
DROP TABLE farm_notes;
DROP TABLE tasks;
