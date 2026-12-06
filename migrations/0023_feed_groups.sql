-- Feed given to several batches and animals at once (a mix shared out): one exit per
-- batch or animal, all with the same group_id; the two photos are taken once.
ALTER TABLE stock_movements ADD COLUMN group_id TEXT;
CREATE INDEX idx_stock_movements_group ON stock_movements (group_id);
