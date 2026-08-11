ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS children_count integer,
  ADD COLUMN IF NOT EXISTS babies_count integer;

UPDATE reservations
SET
  children_count = COALESCE(children_count, 0),
  babies_count = COALESCE(babies_count, 0);

ALTER TABLE reservations
  ALTER COLUMN children_count SET NOT NULL,
  ALTER COLUMN children_count SET DEFAULT 0,
  ALTER COLUMN babies_count SET NOT NULL,
  ALTER COLUMN babies_count SET DEFAULT 0;
