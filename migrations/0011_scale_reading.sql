-- The weight the server reads on a photo of the scale (Workers AI, src/scale.js):
-- read_status is empty until read, then 'ok' (read_kg holds the weight), 'unreadable'
-- (needle scale, blur, glare) or 'failed' (the reading could not run; retried later).
-- Never sent to managers or viewers (shared/tables.js hiddenColumns).
ALTER TABLE attachments ADD COLUMN read_kg REAL;
ALTER TABLE attachments ADD COLUMN read_status TEXT;
ALTER TABLE attachments ADD COLUMN read_at INTEGER;
ALTER TABLE attachments ADD COLUMN read_tries INTEGER NOT NULL DEFAULT 0;
CREATE INDEX idx_attachments_read ON attachments (kind, read_status);
