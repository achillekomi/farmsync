-- Harvests: where they are kept, how long they keep, and their control (shared/stores.js).
-- A store (magasin, grenier) is a plot of kind 'store' on a site. Each stock movement
-- and each harvest may say which store it went into or came out of; a transfer moves a
-- quantity from one store to another. How long a product keeps once harvested raises
-- an alert before it spoils. The expected yield per hectare of a crop flags a poor
-- harvest; a harvest made by a day labourers' task gives the kilos per work day.

ALTER TABLE items ADD COLUMN keeps_days INTEGER;
ALTER TABLE crops ADD COLUMN yield_kg_per_ha REAL;

ALTER TABLE stock_movements ADD COLUMN store_id TEXT;
ALTER TABLE stock_movements ADD COLUMN to_store_id TEXT;
ALTER TABLE stock_movements ADD COLUMN loss_cause TEXT;
CREATE INDEX idx_stock_movements_store ON stock_movements (store_id);

ALTER TABLE harvests ADD COLUMN store_id TEXT;
ALTER TABLE harvests ADD COLUMN task_id TEXT;
CREATE INDEX idx_harvests_task ON harvests (task_id);
