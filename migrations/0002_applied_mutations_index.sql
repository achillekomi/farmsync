-- Lets the server prune old idempotency records without scanning the table.
CREATE INDEX idx_applied_mutations_applied_at ON applied_mutations (applied_at);
