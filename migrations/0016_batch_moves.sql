-- A batch changes building: the whole batch, or part of it into a new batch
-- (shared/tables.js batch_moves).
CREATE TABLE batch_moves (
  id TEXT PRIMARY KEY,
  farm_id TEXT NOT NULL,
  batch_id TEXT NOT NULL,
  date TEXT NOT NULL,
  to_plot_id TEXT NOT NULL,
  heads INTEGER,              -- empty: the whole batch moved
  new_batch_id TEXT,          -- the batch the moved part started
  note TEXT,
  created_by TEXT,
  created_at INTEGER NOT NULL,
  updated_by TEXT,
  updated_at INTEGER NOT NULL,
  deleted INTEGER NOT NULL DEFAULT 0,
  seq INTEGER NOT NULL
);
CREATE INDEX batch_moves_seq ON batch_moves (seq);
CREATE INDEX batch_moves_farm_seq ON batch_moves (farm_id, seq);
CREATE INDEX batch_moves_batch ON batch_moves (batch_id);
