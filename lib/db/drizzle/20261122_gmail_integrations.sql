ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS external_reservation_id text,
  ADD COLUMN IF NOT EXISTS external_confirmation_code text,
  ADD COLUMN IF NOT EXISTS sync_source text,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS reservations_external_identity_idx
  ON reservations(platform, external_reservation_id)
  WHERE external_reservation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS reservation_email_messages (
  id bigserial PRIMARY KEY,
  provider_message_id text NOT NULL UNIQUE,
  internet_message_id text,
  platform text CHECK (platform IN ('airbnb', 'booking', 'vrbo')),
  external_reservation_id text,
  event_type text CHECK (event_type IN ('new', 'modified', 'cancelled')),
  received_at timestamptz,
  subject text,
  sender text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processed', 'review', 'failed', 'ignored')),
  parsed_payload jsonb,
  error text,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS reservation_email_messages_status_idx
  ON reservation_email_messages(status, received_at);
