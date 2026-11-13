ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS booking_date date;

UPDATE reservations
SET booking_date = created_at::date
WHERE booking_date IS NULL;

ALTER TABLE reservations
  ALTER COLUMN booking_date SET DEFAULT CURRENT_DATE,
  ALTER COLUMN booking_date SET NOT NULL;
