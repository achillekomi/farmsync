-- What a bought animal cost: the day it was bought, the price and the account that paid
-- (the manager's cash, the owner, or a supplier's debt). A batch gets the account too.
-- The money leaves that account and counts in the species' margin (shared/money.js,
-- shared/report.js).
ALTER TABLE animals ADD COLUMN purchase_date TEXT;
ALTER TABLE animals ADD COLUMN purchase_cost INTEGER;
ALTER TABLE animals ADD COLUMN account_id TEXT;
ALTER TABLE batches ADD COLUMN account_id TEXT;
