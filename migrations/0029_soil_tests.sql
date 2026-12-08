-- A soil analysis of a plot (optional, every 3 to 5 years): the lab's main results and
-- a photo of its bulletin (attachments). See shared/tables.js soil_tests.
CREATE TABLE soil_tests (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  date TEXT NOT NULL,          -- the day the soil was sampled (or the bulletin's date)
  plot_id TEXT NOT NULL,
  lab TEXT,
  ph REAL,
  organic_matter REAL,         -- percent
  nitrogen TEXT,               -- as written on the bulletin (value and unit, or « faible »)
  phosphorus TEXT,
  potassium TEXT,
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX soil_tests_seq ON soil_tests (seq);
CREATE INDEX soil_tests_farm_seq ON soil_tests (farm_id, seq);
CREATE INDEX soil_tests_plot ON soil_tests (plot_id);
