-- A mix ground in the farm's machine: products bought for feed and plants grown on the
-- farm. The plants put in (kg) are written on the feed made; they cost nothing (their
-- cost stays in their crop). The products go out of the stock as for a formula.
ALTER TABLE feed_batches_made ADD COLUMN farm_plants_kg REAL;
