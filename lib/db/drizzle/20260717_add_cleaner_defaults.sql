ALTER TABLE cleanings
  ADD COLUMN IF NOT EXISTS cleaner_name text;

UPDATE cleanings
SET cleaner_name = 'Nevi'
WHERE cleaner_name IS NULL OR btrim(cleaner_name) = '';

ALTER TABLE cleanings
  ALTER COLUMN cleaner_name SET DEFAULT 'Nevi',
  ALTER COLUMN cleaner_name SET NOT NULL;

ALTER TABLE withdrawals
  ADD COLUMN IF NOT EXISTS cleaner_name text;

UPDATE withdrawals
SET cleaner_name = 'Nevi'
WHERE cleaner_name IS NULL OR btrim(cleaner_name) = '';

ALTER TABLE withdrawals
  ALTER COLUMN cleaner_name SET DEFAULT 'Nevi',
  ALTER COLUMN cleaner_name SET NOT NULL;
