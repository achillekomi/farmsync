-- The languages offered on a farm, chosen by its owner or the admin: "fr,ee,en".
-- Empty (NULL) = every language. A person chooses among the languages of their farms.
ALTER TABLE farms ADD COLUMN languages TEXT;
