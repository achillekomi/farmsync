-- Day labourers' tasks (shared/worktasks.js): a piece of work paid when the owner has
-- checked it (weeding a plot, planting cuttings, repairing a pen…). The proof is in the
-- photos taken in the app (before, after, the group at work), each with the phone's time
-- and, when the phone gives it, its position; the workers present are attendance rows
-- carrying the task. Their pay counts as owed only once the owner approves the task.

CREATE TABLE work_tasks (
  id          TEXT PRIMARY KEY,
  farm_id     TEXT NOT NULL,
  date        TEXT NOT NULL,
  title       TEXT NOT NULL,
  species_id  TEXT,
  crop_id     TEXT,
  cycle_id    TEXT,
  plot_id     TEXT,
  quantity    REAL,
  unit        TEXT,
  price       INTEGER,
  note        TEXT,
  review      TEXT,
  review_note TEXT,
  created_by  TEXT,
  created_at  INTEGER NOT NULL,
  updated_by  TEXT,
  updated_at  INTEGER NOT NULL,
  deleted     INTEGER NOT NULL DEFAULT 0,
  seq         INTEGER NOT NULL
);
CREATE INDEX idx_work_tasks_seq ON work_tasks (seq);
CREATE INDEX idx_work_tasks_farm_seq ON work_tasks (farm_id, seq);
CREATE INDEX idx_work_tasks_cycle ON work_tasks (cycle_id);

ALTER TABLE attendance ADD COLUMN task_id TEXT;
CREATE INDEX idx_attendance_task ON attendance (task_id);
ALTER TABLE payments ADD COLUMN task_id TEXT;
CREATE INDEX idx_payments_task ON payments (task_id);

-- When and where a proof photo was taken: the phone's clock when it was added, the
-- file's own time (an old photo from the gallery shows), and the position.
ALTER TABLE attachments ADD COLUMN captured_at INTEGER;
ALTER TABLE attachments ADD COLUMN taken_at INTEGER;
ALTER TABLE attachments ADD COLUMN gps_lat REAL;
ALTER TABLE attachments ADD COLUMN gps_lng REAL;
ALTER TABLE attachments ADD COLUMN gps_accuracy REAL;
