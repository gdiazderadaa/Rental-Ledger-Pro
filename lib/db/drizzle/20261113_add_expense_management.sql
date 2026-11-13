DO $$ BEGIN
  CREATE TYPE expense_vat_treatment AS ENUM ('with_vat', 'no_vat', 'unknown');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE expense_status AS ENUM ('pending', 'confirmed');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

DO $$ BEGIN
  CREATE TYPE recurring_frequency AS ENUM ('monthly', 'annual');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

CREATE TABLE IF NOT EXISTS recurring_expenses (
  id serial PRIMARY KEY,
  concept text NOT NULL,
  frequency recurring_frequency NOT NULL,
  day_of_month integer NOT NULL CHECK (day_of_month BETWEEN 1 AND 31),
  month_of_year integer CHECK (month_of_year BETWEEN 1 AND 12),
  start_date date NOT NULL,
  end_date date,
  vat_treatment expense_vat_treatment NOT NULL DEFAULT 'unknown',
  vat_rate numeric(5,2),
  vat_deductible boolean NOT NULL DEFAULT false,
  email_notification boolean NOT NULL DEFAULT true,
  notes text,
  active boolean NOT NULL DEFAULT true,
  created_at timestamp NOT NULL DEFAULT now(),
  CHECK (end_date IS NULL OR end_date >= start_date),
  CHECK (vat_rate IS NULL OR (vat_rate >= 0 AND vat_rate <= 100)),
  CHECK (vat_treatment = 'with_vat' OR (vat_rate IS NULL AND vat_deductible = false)),
  CHECK ((frequency = 'monthly' AND month_of_year IS NULL) OR
         (frequency = 'annual' AND month_of_year IS NOT NULL))
);

CREATE TABLE IF NOT EXISTS recurring_expense_amounts (
  id serial PRIMARY KEY,
  recurrence_id integer NOT NULL REFERENCES recurring_expenses(id) ON DELETE CASCADE,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  effective_from date NOT NULL,
  created_at timestamp NOT NULL DEFAULT now(),
  CONSTRAINT recurring_expense_amounts_effective_unique UNIQUE (recurrence_id, effective_from)
);

CREATE TABLE IF NOT EXISTS expenses (
  id serial PRIMARY KEY,
  concept text NOT NULL,
  date date NOT NULL,
  amount numeric(10,2) NOT NULL CHECK (amount > 0),
  vat_treatment expense_vat_treatment NOT NULL DEFAULT 'unknown',
  vat_rate numeric(5,2),
  vat_deductible boolean NOT NULL DEFAULT false,
  status expense_status NOT NULL DEFAULT 'confirmed',
  notes text,
  document_type text,
  is_legacy_one_off boolean NOT NULL DEFAULT false,
  recurrence_id integer REFERENCES recurring_expenses(id) ON DELETE SET NULL,
  scheduled_for date,
  email_notification_status text NOT NULL DEFAULT 'not_requested',
  email_notification_error text,
  year integer NOT NULL,
  month integer NOT NULL CHECK (month BETWEEN 1 AND 12),
  created_at timestamp NOT NULL DEFAULT now(),
  CHECK (vat_rate IS NULL OR (vat_rate >= 0 AND vat_rate <= 100)),
  CHECK (vat_treatment = 'with_vat' OR (vat_rate IS NULL AND vat_deductible = false))
);

CREATE INDEX IF NOT EXISTS expenses_date_idx ON expenses(date);
CREATE UNIQUE INDEX IF NOT EXISTS expenses_recurrence_schedule_unique
  ON expenses(recurrence_id, scheduled_for);

INSERT INTO expenses (
  id, concept, date, amount, vat_treatment, vat_rate, vat_deductible,
  status, notes, is_legacy_one_off, year, month, created_at
)
SELECT id, concept, date, amount, 'unknown', NULL, false,
       'confirmed', notes, true, year, month, created_at
FROM one_off_expenses
ON CONFLICT (id) DO NOTHING;

SELECT setval(
  pg_get_serial_sequence('expenses', 'id'),
  GREATEST(COALESCE((SELECT MAX(id) FROM expenses), 1), 1),
  EXISTS (SELECT 1 FROM expenses)
);
