-- FarmSync POC schema
-- Every synced table carries:
--   seq        global, server-assigned, strictly increasing change number (the sync cursor)
--   deleted    soft-delete flag (tombstone) so deletions propagate to devices
--   updated_at server time of the last accepted change (ms)
-- IDs are UUIDs generated on the device, so offline phones never collide.

CREATE TABLE counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT INTO counters (name, value) VALUES ('seq', 0);

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  email         TEXT NOT NULL UNIQUE,
  name          TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin', 'worker')),
  farm_id       TEXT,
  pw_hash       TEXT NOT NULL,
  pw_salt       TEXT NOT NULL,
  token_version INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_at    INTEGER NOT NULL,
  seq           INTEGER NOT NULL DEFAULT 0
);
CREATE INDEX idx_users_seq ON users (seq);

CREATE TABLE farms (
  id         TEXT PRIMARY KEY,
  name       TEXT NOT NULL,
  location   TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  seq        INTEGER NOT NULL
);
CREATE INDEX idx_farms_seq ON farms (seq);

CREATE TABLE tasks (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  title       TEXT NOT NULL,
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'doing', 'done')),
  priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  due_date    TEXT,
  assigned_to TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_tasks_seq ON tasks (seq);
CREATE INDEX idx_tasks_farm_seq ON tasks (farm_id, seq);

CREATE TABLE comments (
  id         TEXT PRIMARY KEY,
  task_id    TEXT NOT NULL,
  farm_id    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  seq        INTEGER NOT NULL
);
CREATE INDEX idx_comments_seq ON comments (seq);
CREATE INDEX idx_comments_farm_seq ON comments (farm_id, seq);

CREATE TABLE attachments (
  id         TEXT PRIMARY KEY,
  task_id    TEXT NOT NULL,
  farm_id    TEXT NOT NULL,
  name       TEXT NOT NULL,
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  width      INTEGER,
  height     INTEGER,
  uploaded   INTEGER NOT NULL DEFAULT 0,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  seq        INTEGER NOT NULL
);
CREATE INDEX idx_attachments_seq ON attachments (seq);
CREATE INDEX idx_attachments_farm_seq ON attachments (farm_id, seq);

-- Idempotency: every client mutation has its own UUID. If a phone retries a push
-- after a dropped connection, already-applied mutations are skipped.
CREATE TABLE applied_mutations (
  id         TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
