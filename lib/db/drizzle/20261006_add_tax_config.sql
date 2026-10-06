CREATE TABLE IF NOT EXISTS tax_config (
  id serial PRIMARY KEY,
  concept text NOT NULL,
  percentage numeric(5,2) NOT NULL,
  effective_from date NOT NULL,
  effective_to date,
  created_at timestamp NOT NULL DEFAULT now()
);
