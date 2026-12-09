-- Controls on the day labourers' presence (shared/worktasks.js staffChecks):
-- the daily roll call carries a photo of the group, taken in the app with its time and
-- position (attachments of roll_calls, kind 'group'); the server counts the people on it
-- (Workers AI, src/people.js) into read_people, which managers never receive; each
-- worker can have a photo of his face (attachments of workers, kind 'face'); the owner's
-- surprise phone calls to workers picked at random each week (worker_checks, owner only).

CREATE TABLE roll_calls (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_roll_calls_seq ON roll_calls (seq);
CREATE INDEX idx_roll_calls_farm_seq ON roll_calls (farm_id, seq);

CREATE TABLE worker_checks (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  worker_id   TEXT NOT NULL,
  day         TEXT NOT NULL,
  result      TEXT NOT NULL,
  note        TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_worker_checks_seq ON worker_checks (seq);
CREATE INDEX idx_worker_checks_farm_seq ON worker_checks (farm_id, seq);
CREATE INDEX idx_worker_checks_worker ON worker_checks (worker_id);

ALTER TABLE attachments ADD COLUMN read_people INTEGER;
