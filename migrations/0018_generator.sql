-- Fuel control of the water pumping (shared/fieldwork.js fuelControl, Water screen).
-- The generator and the pump are described once per farm; each run of the generator
-- (a pumping, or the rare other use) gives its hours, from the start and end times or
-- from the hour meter. Hours x litres per hour = the fuel it should have used, compared
-- with the fuel declared, and with the fuel bought between two counts of the can.
ALTER TABLE farms ADD COLUMN generator_model TEXT;          -- make and model
ALTER TABLE farms ADD COLUMN generator_fuel TEXT;           -- petrol or diesel
ALTER TABLE farms ADD COLUMN generator_kva REAL;            -- generator power (kVA)
ALTER TABLE farms ADD COLUMN pump_power_kw REAL;            -- pump power (kW)
ALTER TABLE farms ADD COLUMN generator_l_per_hour REAL;     -- fuel per hour of pumping (owner only)
ALTER TABLE farms ADD COLUMN pump_flow_m3_per_hour REAL;    -- water pumped per hour (m3)
ALTER TABLE farms ADD COLUMN hour_meter INTEGER;            -- 1: the generator has an hour meter
ALTER TABLE farms ADD COLUMN fuel_gap_alert_ratio REAL;     -- alert above this share (empty: 15 %) (owner only)

-- fuel_log.operation gains 'other_use' (the generator ran for something else) and
-- 'fuel_count' (litres measured in the can); the allowed values live in shared/tables.js.
ALTER TABLE fuel_log ADD COLUMN start_time TEXT;            -- HH:MM
ALTER TABLE fuel_log ADD COLUMN end_time TEXT;              -- HH:MM
ALTER TABLE fuel_log ADD COLUMN meter_start REAL;           -- hour meter before
ALTER TABLE fuel_log ADD COLUMN meter_end REAL;             -- hour meter after
ALTER TABLE fuel_log ADD COLUMN plot_id TEXT;               -- the plot watered
CREATE INDEX idx_fuel_log_plot ON fuel_log (plot_id);
