-- Idempotent baseline reconciliation for dev/test databases forked before the
-- platform commission configuration was introduced. Existing values are kept.
CREATE TABLE IF NOT EXISTS platform_commission_config (
  id serial PRIMARY KEY,
  platform text NOT NULL UNIQUE CHECK (platform IN ('booking', 'airbnb', 'vrbo')),
  commission_percentage numeric(5,2) NOT NULL,
  payment_fee_percentage numeric(5,2) NOT NULL DEFAULT 0,
  commission_vat_percentage numeric(5,2) NOT NULL DEFAULT 0,
  created_at timestamp NOT NULL DEFAULT now()
);

INSERT INTO platform_commission_config
  (platform, commission_percentage, payment_fee_percentage, commission_vat_percentage)
VALUES
  ('booking', 15.00, 1.30, 21.00),
  ('airbnb', 15.50, 0.00, 20.00),
  ('vrbo', 12.00, 0.00, 0.00)
ON CONFLICT (platform) DO NOTHING;
