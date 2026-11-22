CREATE TABLE IF NOT EXISTS reservation_email_subscriptions (
  subscription_id text PRIMARY KEY,
  resource text NOT NULL,
  client_state_hash text NOT NULL,
  expires_at timestamptz NOT NULL,
  status text NOT NULL DEFAULT 'active',
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS reservation_email_jobs (
  id bigserial PRIMARY KEY,
  subscription_id text NOT NULL,
  resource text NOT NULL,
  message_id text,
  change_type text,
  received_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','processing','processed','failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  processed_at timestamptz,
  UNIQUE(subscription_id,resource)
);

CREATE INDEX IF NOT EXISTS reservation_email_jobs_pending_idx
  ON reservation_email_jobs(status,received_at);

CREATE INDEX IF NOT EXISTS whatsapp_notification_outbox_delivery_idx
  ON whatsapp_notification_outbox(provider_message_id)
  WHERE provider_message_id IS NOT NULL;
