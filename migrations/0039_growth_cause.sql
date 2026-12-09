-- Weight tracking (shared/weights.js). A manager's weighing more than 15 % under the
-- weight expected at that age carries his explanation: a cause (illness, lack of feed,
-- heat…) and a few words. He gives it when he saves the weighing, or later on the
-- batch or the animal (fillLater: once, while it is still empty).
ALTER TABLE livestock_events ADD COLUMN growth_cause TEXT;
ALTER TABLE livestock_events ADD COLUMN growth_note TEXT;
