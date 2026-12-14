CREATE TABLE IF NOT EXISTS nuki_access_code_reminders (
  id bigserial PRIMARY KEY,
  reservation_id integer NOT NULL REFERENCES reservations(id) ON DELETE CASCADE,
  check_in_date date NOT NULL,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','sending','sent','cancelled')),
  attempts integer NOT NULL DEFAULT 0,
  locked_at timestamptz,
  sent_at timestamptz,
  last_error text,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (reservation_id,check_in_date)
);
CREATE INDEX IF NOT EXISTS nuki_access_code_reminders_pending_idx
  ON nuki_access_code_reminders(status,check_in_date);
