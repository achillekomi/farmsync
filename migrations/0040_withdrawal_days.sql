-- Withdrawal periods (délais d'attente) worked out by the app. A health product says how
-- many days its meat (or milk) and its eggs must not be sold after it is given; a care
-- with that product then gets its "do not sell before" dates by itself. The eggs of a
-- batch under an egg withdrawal do not enter the stock of eggs (shared/stock.js).
ALTER TABLE items ADD COLUMN withdrawal_days INTEGER;
ALTER TABLE items ADD COLUMN egg_withdrawal_days INTEGER;
ALTER TABLE livestock_events ADD COLUMN egg_withdrawal_until TEXT;
