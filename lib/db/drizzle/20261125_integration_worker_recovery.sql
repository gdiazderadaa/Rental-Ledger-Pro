ALTER TABLE reservation_email_jobs
  ADD COLUMN IF NOT EXISTS updated_at timestamptz NOT NULL DEFAULT now();

ALTER TABLE whatsapp_notification_outbox
  ADD COLUMN IF NOT EXISTS claimed_at timestamptz;
