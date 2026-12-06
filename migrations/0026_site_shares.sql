-- The part of the staff's cost the owner puts on each site (empty: shared by the
-- animals' needs). Decided with the owner on 2026-12-06: the manager enters nothing more.
ALTER TABLE sites ADD COLUMN labour_share REAL;
