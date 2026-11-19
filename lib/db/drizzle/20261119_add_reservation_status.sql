ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active';
