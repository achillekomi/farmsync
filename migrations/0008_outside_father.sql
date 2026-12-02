-- A father that never lived on the farm (a mother bought already pregnant, a borrowed
-- male): his name, so that young with the same outside father are treated as
-- half-siblings by "Check a couple" (shared/livestock.js).
ALTER TABLE animals ADD COLUMN outside_father TEXT;
