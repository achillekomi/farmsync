-- Foundation schema.
--
-- Every synced table carries:
--   id          UUID generated on the phone (never auto-increment)
--   seq         global, server-assigned, strictly increasing change number (the sync cursor)
--   deleted     soft delete (tombstone), so deletions reach every phone
--   created_by, created_at, updated_by, updated_at   set by the server (ms)
--   its scope column (farm_id, or id for farms) indexed together with seq
-- Each change bumps counters.seq and writes the row with the new value, in one batch.

CREATE TABLE counters (
  name  TEXT PRIMARY KEY,
  value INTEGER NOT NULL
);
INSERT INTO counters (name, value) VALUES ('seq', 0);

-- Idempotency: every change sent by a phone has its own UUID. A retry after a
-- dropped connection is recognised and skipped.
CREATE TABLE applied_mutations (
  id         TEXT PRIMARY KEY,
  applied_at INTEGER NOT NULL
);
CREATE INDEX idx_applied_mutations_applied_at ON applied_mutations (applied_at);

-- People. A person signs in with an e-mail or a phone number (E.164), and a
-- password or a 4–6 digit PIN. Roles live in farm_members, except the platform admin flag.
CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT UNIQUE,
  phone         TEXT UNIQUE,
  secret_kind   TEXT NOT NULL CHECK (secret_kind IN ('password', 'pin')),
  secret_hash   TEXT NOT NULL,
  secret_salt   TEXT NOT NULL,
  is_admin      INTEGER NOT NULL DEFAULT 0,
  lang          TEXT CHECK (lang IN ('fr', 'ee', 'en')),
  token_version INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_by    TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  seq           INTEGER NOT NULL,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);
CREATE INDEX idx_users_seq ON users (seq);

-- Failed sign-ins, per account ('acct:<user id>') and per IP ('ip:<address>').
CREATE TABLE login_failures (
  key          TEXT PRIMARY KEY,
  failures     INTEGER NOT NULL,
  locked_until INTEGER NOT NULL,
  next_lock_ms INTEGER NOT NULL,
  updated_at   INTEGER NOT NULL
);

CREATE TABLE farms (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL,
  location         TEXT,
  default_language TEXT NOT NULL DEFAULT 'fr',
  timezone         TEXT NOT NULL DEFAULT 'Africa/Lome',
  created_by       TEXT,
  created_at       INTEGER NOT NULL,
  updated_by       TEXT,
  updated_at       INTEGER NOT NULL,
  deleted          INTEGER NOT NULL DEFAULT 0,
  seq              INTEGER NOT NULL
);
CREATE INDEX idx_farms_seq ON farms (seq);
CREATE INDEX idx_farms_id_seq ON farms (id, seq);

-- One row per person per farm. Removing someone from a farm is a soft delete,
-- so phones learn about it at their next sync.
CREATE TABLE farm_members (
  id         TEXT PRIMARY KEY,
  user_id    TEXT NOT NULL REFERENCES users (id),
  farm_id    TEXT NOT NULL REFERENCES farms (id),
  role       TEXT NOT NULL CHECK (role IN ('owner', 'manager', 'viewer')),
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  seq        INTEGER NOT NULL,
  UNIQUE (user_id, farm_id)
);
CREATE INDEX idx_farm_members_seq ON farm_members (seq);
CREATE INDEX idx_farm_members_farm_seq ON farm_members (farm_id, seq);
CREATE INDEX idx_farm_members_user ON farm_members (user_id);

-- ---------- example entities (prove the foundation; replaced by the farm's tables) ----------

CREATE TABLE tasks (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  title       TEXT NOT NULL,
  notes       TEXT,
  status      TEXT NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'doing', 'done')),
  priority    TEXT NOT NULL DEFAULT 'normal' CHECK (priority IN ('low', 'normal', 'high')),
  due_date    TEXT,
  assigned_to TEXT,
  cost        INTEGER,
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
  farm_id    TEXT NOT NULL,
  task_id    TEXT NOT NULL,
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
CREATE INDEX idx_comments_task ON comments (task_id);

CREATE TABLE farm_notes (
  id         TEXT PRIMARY KEY,
  farm_id    TEXT NOT NULL,
  body       TEXT NOT NULL,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted    INTEGER NOT NULL DEFAULT 0,
  seq        INTEGER NOT NULL
);
CREATE INDEX idx_farm_notes_seq ON farm_notes (seq);
CREATE INDEX idx_farm_notes_farm_seq ON farm_notes (farm_id, seq);

CREATE TABLE attachments (
  id           TEXT PRIMARY KEY,
  farm_id      TEXT NOT NULL,
  parent_table TEXT NOT NULL,
  parent_id    TEXT NOT NULL,
  name         TEXT NOT NULL,
  mime         TEXT NOT NULL,
  size         INTEGER NOT NULL,
  width        INTEGER,
  height       INTEGER,
  uploaded     INTEGER NOT NULL DEFAULT 0,
  created_by   TEXT,
  created_at   INTEGER NOT NULL,
  updated_by   TEXT,
  updated_at   INTEGER NOT NULL,
  deleted      INTEGER NOT NULL DEFAULT 0,
  seq          INTEGER NOT NULL
);
CREATE INDEX idx_attachments_seq ON attachments (seq);
CREATE INDEX idx_attachments_farm_seq ON attachments (farm_id, seq);
CREATE INDEX idx_attachments_parent ON attachments (parent_id);
