-- Add optional booking gross amount for Booking reservations
ALTER TABLE reservations
ADD COLUMN booking_gross_amount numeric(10,2);
