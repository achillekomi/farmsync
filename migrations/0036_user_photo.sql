-- Profile photo (09/12/2026, owner's choice: each person adds their photo and corrects
-- their name in Compte). A small JPEG kept as a data URL (shared/validate.js profilePhotoError),
-- sent to the phones of the person's farms with their name, so it shows offline.
ALTER TABLE users ADD COLUMN photo TEXT;
