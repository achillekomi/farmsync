-- A farm in Cameroon that grows crops only (Terre d'Evasion Moundi, 08/12/2026):
-- - farms.timezone may now be Africa/Douala (UTC+1), checked by shared/tables.js;
-- - the Livestock module can be turned off: with every farm of a person at 0, the
--   Livestock tab is hidden. Every farm so far keeps its animals (default 1).
ALTER TABLE farms ADD COLUMN module_livestock INTEGER NOT NULL DEFAULT 1;
