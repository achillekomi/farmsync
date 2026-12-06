-- Vaccine controls (shared/vet.js): the right dose, the expiry date, the opened vial.

-- The dose for one animal, in the product's usual unit (1 dose, 2 ml…): on the product,
-- or on the health plan's care (it wins). The vial size, and how long an opened vial
-- keeps (hours): what is left after that is lost.
ALTER TABLE items ADD COLUMN dose_per_head REAL;
ALTER TABLE items ADD COLUMN doses_per_vial INTEGER;
ALTER TABLE items ADD COLUMN use_within_hours INTEGER;
ALTER TABLE health_plan ADD COLUMN dose_per_head REAL;

-- The lot number and expiry date written on the box, on each entry into the stock.
ALTER TABLE stock_movements ADD COLUMN lot_number TEXT;
ALTER TABLE stock_movements ADD COLUMN expiry_date TEXT;
