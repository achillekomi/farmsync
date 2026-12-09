-- Settings of the whole app, not of one farm (09/12/2026): who publishes it, for the
-- legal notice, the privacy policy and the terms of use (src/legal.js). Read by anyone,
-- even before signing in; changed by an admin only. Not synced: one row per key, the
-- value a JSON object.
CREATE TABLE app_settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL
);
-- Until an admin saves them, the facts come from shared/legal.js (LEGAL_DEFAULTS).
