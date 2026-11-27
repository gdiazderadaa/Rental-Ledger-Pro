ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS guest_service_fee numeric(10, 2);
