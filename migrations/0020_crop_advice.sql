-- Advice for the crops from the weather (shared/crop-advice.js, Today screen).
-- What depends on the place is a farm setting: the sowing months of the two rainy
-- seasons, the rain that makes the soil ready to sow, the days that make a dry spell.
ALTER TABLE farms ADD COLUMN sowing1_from INTEGER;   -- first season: first sowing month (1-12)
ALTER TABLE farms ADD COLUMN sowing1_to INTEGER;     -- first season: last sowing month
ALTER TABLE farms ADD COLUMN sowing2_from INTEGER;   -- second season: first sowing month
ALTER TABLE farms ADD COLUMN sowing2_to INTEGER;     -- second season: last sowing month
ALTER TABLE farms ADD COLUMN sowing_rain_mm REAL;    -- rain over 3 days that allows sowing
ALTER TABLE farms ADD COLUMN dry_spell_days INTEGER; -- days without rain that make a dry spell

-- The type of each crop (cereal, legume, vegetable, tuber, tree_crop, other); empty:
-- guessed from its name.
ALTER TABLE crops ADD COLUMN crop_type TEXT;

-- Every farm so far is around Badja (Togo, Maritime region): rains from April to July
-- and from September to November; maize, cowpea, groundnut and cassava are sown from
-- March to May and in August-September. New farms take these from the template; a farm
-- elsewhere changes them in its settings. The rows go back to the phones (new seq).
UPDATE farms SET sowing1_from = 3, sowing1_to = 5, sowing2_from = 8, sowing2_to = 9, sowing_rain_mm = 20, dry_spell_days = 10,
  updated_at = (unixepoch() * 1000), seq = n.s
FROM (
  SELECT id, (SELECT value FROM counters WHERE name = 'seq') + ROW_NUMBER() OVER (ORDER BY seq) AS s
  FROM farms WHERE deleted = 0
) AS n
WHERE farms.id = n.id;
UPDATE counters SET value = MAX(value, (SELECT COALESCE(MAX(seq), 0) FROM farms)) WHERE name = 'seq';
