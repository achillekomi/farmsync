-- What FarmSync brings a farm against what it costs (shared/roi.js, owner's dashboard).
-- The "before" figures are declared once by the owner, from the farm's notebook, and
-- can be changed. Never sent to managers or viewers (shared/tables.js hiddenColumns).
ALTER TABLE farms ADD COLUMN roi_start_date TEXT;            -- first day with the app
ALTER TABLE farms ADD COLUMN roi_tool_cost_year INTEGER;     -- value of the app a year (F, may be indicative)
ALTER TABLE farms ADD COLUMN roi_base_egg_loss_trays REAL;   -- trays of eggs lost a month before
ALTER TABLE farms ADD COLUMN roi_base_feed_loss_bags REAL;   -- 50 kg bags of feed lost a month before
ALTER TABLE farms ADD COLUMN roi_base_mortality REAL;        -- share of laying hens dying a month before
ALTER TABLE farms ADD COLUMN roi_base_laying REAL;           -- share of hens laying each day before (shown only)
ALTER TABLE farms ADD COLUMN roi_hen_value INTEGER;          -- what one laying hen is worth (F)
