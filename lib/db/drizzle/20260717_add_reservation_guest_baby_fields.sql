ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS guests_count integer,
  ADD COLUMN IF NOT EXISTS needs_crib boolean,
  ADD COLUMN IF NOT EXISTS needs_high_chair boolean,
  ADD COLUMN IF NOT EXISTS needs_baby_bath boolean;

UPDATE reservations
SET
  guests_count = COALESCE(guests_count, 1),
  needs_crib = COALESCE(needs_crib, false),
  needs_high_chair = COALESCE(needs_high_chair, false),
  needs_baby_bath = COALESCE(needs_baby_bath, false);

ALTER TABLE reservations
  ALTER COLUMN guests_count SET NOT NULL,
  ALTER COLUMN guests_count SET DEFAULT 1,
  ALTER COLUMN needs_crib SET NOT NULL,
  ALTER COLUMN needs_crib SET DEFAULT false,
  ALTER COLUMN needs_high_chair SET NOT NULL,
  ALTER COLUMN needs_high_chair SET DEFAULT false,
  ALTER COLUMN needs_baby_bath SET NOT NULL,
  ALTER COLUMN needs_baby_bath SET DEFAULT false;
