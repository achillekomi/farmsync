-- The farm's accountant: the month's accounts are e-mailed there on the 1st
-- (shared/accounting.js, src/cron.js). Never sent to managers or viewers.
ALTER TABLE farms ADD COLUMN accountant_emails TEXT;
