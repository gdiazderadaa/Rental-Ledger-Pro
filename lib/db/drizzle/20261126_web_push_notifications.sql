CREATE TABLE IF NOT EXISTS push_enrollment_invites (
 id bigserial PRIMARY KEY, token_hash text NOT NULL UNIQUE, expires_at timestamptz NOT NULL,
 used_at timestamptz, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS push_notification_devices (
 id bigserial PRIMARY KEY, display_name text NOT NULL, endpoint text NOT NULL UNIQUE,
 p256dh text NOT NULL, auth text NOT NULL, enabled boolean NOT NULL DEFAULT true,
 notify_new boolean NOT NULL DEFAULT true, notify_modified boolean NOT NULL DEFAULT true,
 notify_cancelled boolean NOT NULL DEFAULT true, created_at timestamptz NOT NULL DEFAULT now(),
 last_seen_at timestamptz
);
CREATE INDEX IF NOT EXISTS push_notification_devices_enabled_idx ON push_notification_devices(enabled);
DROP TABLE IF EXISTS whatsapp_message_tracking CASCADE;
DROP TABLE IF EXISTS whatsapp_notification_outbox CASCADE;
DROP TABLE IF EXISTS whatsapp_notification_recipients CASCADE;
