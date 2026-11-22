-- Rental Ledger Pro: Outlook import and WhatsApp notification foundation.
-- Apply to a disposable local database when testing this feature branch.

CREATE TABLE IF NOT EXISTS reservation_email_integrations (
  id serial PRIMARY KEY,
  provider text NOT NULL UNIQUE CHECK (provider IN ('microsoft_graph')),
  mailbox_address text,
  encrypted_token_cache text,
  status text NOT NULL DEFAULT 'disconnected',
  last_sync_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reservation_email_subscriptions (
  id serial PRIMARY KEY,
  integration_id integer NOT NULL REFERENCES reservation_email_integrations(id) ON DELETE CASCADE,
  provider_subscription_id text NOT NULL UNIQUE,
  resource text NOT NULL,
  expires_at timestamptz NOT NULL,
  client_state_hash text NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reservation_email_messages (
  id bigserial PRIMARY KEY,
  integration_id integer NOT NULL REFERENCES reservation_email_integrations(id) ON DELETE CASCADE,
  provider_message_id text NOT NULL,
  internet_message_id text,
  platform text CHECK (platform IN ('airbnb', 'booking', 'vrbo')),
  external_reservation_id text,
  event_type text CHECK (event_type IN ('new', 'modified', 'cancelled')),
  received_at timestamptz,
  subject text,
  sender text,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'processing', 'processed', 'review', 'failed', 'ignored')),
  parsed_payload jsonb,
  error text,
  processed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (integration_id, provider_message_id)
);

CREATE INDEX IF NOT EXISTS reservation_email_messages_status_idx
  ON reservation_email_messages(status, received_at);

CREATE INDEX IF NOT EXISTS reservation_email_messages_external_idx
  ON reservation_email_messages(platform, external_reservation_id);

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
