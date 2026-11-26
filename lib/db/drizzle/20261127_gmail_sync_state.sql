CREATE TABLE IF NOT EXISTS gmail_sync_state (
  id integer PRIMARY KEY DEFAULT 1 CHECK (id = 1),
  history_id text,
  last_success_at timestamptz,
  last_attempt_at timestamptz,
  last_error text,
  updated_at timestamptz NOT NULL DEFAULT now()
);
