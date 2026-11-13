DO $$ BEGIN
  CREATE TYPE tax_type AS ENUM ('irnr', 'output_vat');
EXCEPTION WHEN duplicate_object THEN NULL;
END $$;

ALTER TABLE tax_config
  ADD COLUMN IF NOT EXISTS tax_type tax_type NOT NULL DEFAULT 'irnr';

CREATE INDEX IF NOT EXISTS tax_config_type_effective_idx
  ON tax_config(tax_type, effective_from);
