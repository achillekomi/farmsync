-- Kabiyè ('kbp') joins the languages a person can choose. SQLite can't change a CHECK
-- constraint in place, so the users table is rebuilt with the same columns and data.
-- farm_members references users (id): foreign keys are checked at the end only, and the
-- rows go back into the new users table after the drop so every member finds its person.
PRAGMA defer_foreign_keys = true;

DROP TABLE IF EXISTS users_backup;

CREATE TABLE users_backup AS SELECT id, name, email, phone, secret_kind, secret_hash, secret_salt, is_admin, lang, token_version, active, created_by, created_at, updated_at, seq FROM users;
DROP TABLE users;

CREATE TABLE users (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL,
  email         TEXT UNIQUE,
  phone         TEXT UNIQUE,
  secret_kind   TEXT NOT NULL CHECK (secret_kind IN ('password', 'pin')),
  secret_hash   TEXT NOT NULL,
  secret_salt   TEXT NOT NULL,
  is_admin      INTEGER NOT NULL DEFAULT 0,
  lang          TEXT CHECK (lang IN ('fr', 'ee', 'kbp', 'en')),
  token_version INTEGER NOT NULL DEFAULT 0,
  active        INTEGER NOT NULL DEFAULT 1,
  created_by    TEXT,
  created_at    INTEGER NOT NULL,
  updated_at    INTEGER NOT NULL,
  seq           INTEGER NOT NULL,
  CHECK (email IS NOT NULL OR phone IS NOT NULL)
);

INSERT INTO users (id, name, email, phone, secret_kind, secret_hash, secret_salt, is_admin, lang, token_version, active, created_by, created_at, updated_at, seq)
  SELECT id, name, email, phone, secret_kind, secret_hash, secret_salt, is_admin, lang, token_version, active, created_by, created_at, updated_at, seq FROM users_backup;
DROP TABLE users_backup;
CREATE INDEX idx_users_seq ON users (seq);
