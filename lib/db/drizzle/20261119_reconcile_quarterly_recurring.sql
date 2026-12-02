-- Reconcile older dev forks with the production quarterly recurring-expense support.
ALTER TYPE recurring_frequency ADD VALUE IF NOT EXISTS 'quarterly';

DO $$
DECLARE
  constraint_name text;
BEGIN
  FOR constraint_name IN
    SELECT conname
    FROM pg_constraint
    WHERE conrelid = 'recurring_expenses'::regclass
      AND contype = 'c'
      AND pg_get_constraintdef(oid) LIKE '%frequency%'
      AND pg_get_constraintdef(oid) LIKE '%month_of_year%'
  LOOP
    EXECUTE format('ALTER TABLE recurring_expenses DROP CONSTRAINT %I', constraint_name);
  END LOOP;
END $$;

ALTER TABLE recurring_expenses
  ADD CONSTRAINT recurring_expenses_frequency_month_check
  CHECK (
    (frequency = 'monthly' AND month_of_year IS NULL) OR
    (frequency IN ('quarterly', 'annual') AND month_of_year IS NOT NULL)
  );
