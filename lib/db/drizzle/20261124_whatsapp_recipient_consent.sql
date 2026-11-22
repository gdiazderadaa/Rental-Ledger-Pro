ALTER TABLE whatsapp_notification_recipients
  ADD COLUMN IF NOT EXISTS consent_confirmed boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS consent_confirmed_at timestamptz;
