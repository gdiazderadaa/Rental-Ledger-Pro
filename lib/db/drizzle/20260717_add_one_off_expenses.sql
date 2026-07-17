CREATE TABLE IF NOT EXISTS one_off_expenses (
  id serial PRIMARY KEY,
  date date NOT NULL,
  amount numeric(10,2) NOT NULL,
  concept text NOT NULL,
  notes text,
  year integer NOT NULL,
  month integer NOT NULL,
  created_at timestamp NOT NULL DEFAULT now()
);
