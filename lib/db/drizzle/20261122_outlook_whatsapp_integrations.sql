ALTER TABLE reservations
  ADD COLUMN IF NOT EXISTS external_reservation_id text,
  ADD COLUMN IF NOT EXISTS external_confirmation_code text,
  ADD COLUMN IF NOT EXISTS sync_source text,
  ADD COLUMN IF NOT EXISTS last_synced_at timestamptz;

CREATE UNIQUE INDEX IF NOT EXISTS reservations_external_identity_idx
  ON reservations(platform, external_reservation_id)
  WHERE external_reservation_id IS NOT NULL;

CREATE TABLE IF NOT EXISTS reservation_email_integrations (
  id serial PRIMARY KEY,
  provider text NOT NULL UNIQUE CHECK (provider = 'microsoft_graph'),
  mailbox_address text,
  encrypted_access_token text,
  encrypted_refresh_token text,
  token_expires_at timestamptz,
  oauth_state_hash text,
  oauth_state_expires_at timestamptz,
  delta_link text,
  status text NOT NULL DEFAULT 'disconnected',
  last_sync_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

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

CREATE TABLE IF NOT EXISTS whatsapp_notification_recipients (
  id serial PRIMARY KEY,
  display_name text NOT NULL,
  phone_number text NOT NULL UNIQUE,
  enabled boolean NOT NULL DEFAULT true,
  notify_new boolean NOT NULL DEFAULT true,
  notify_modified boolean NOT NULL DEFAULT true,
  notify_cancelled boolean NOT NULL DEFAULT true,
  platforms text[] NOT NULL DEFAULT ARRAY['airbnb', 'booking', 'vrbo']::text[],
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS whatsapp_notification_outbox (
  id bigserial PRIMARY KEY,
  recipient_id integer NOT NULL REFERENCES whatsapp_notification_recipients(id) ON DELETE CASCADE,
  reservation_id integer NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  event_type text NOT NULL CHECK (event_type IN ('new', 'modified', 'cancelled')),
  event_version text NOT NULL,
  template_name text NOT NULL,
  template_parameters jsonb NOT NULL DEFAULT '{}'::jsonb,
  provider_message_id text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'sending', 'sent', 'delivered', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  next_attempt_at timestamptz NOT NULL DEFAULT now(),
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  sent_at timestamptz,
  UNIQUE (recipient_id, reservation_id, event_type, event_version)
);

CREATE INDEX IF NOT EXISTS whatsapp_notification_outbox_pending_idx
  ON whatsapp_notification_outbox(status, next_attempt_at);
