CREATE TABLE qris_checkouts (
  id uuid PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id),
  snapshot jsonb NOT NULL,
  proof bytea,
  proof_version uuid,
  order_id text UNIQUE REFERENCES orders(id),
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((proof IS NULL) = (proof_version IS NULL)),
  CHECK (order_id IS NULL OR proof IS NOT NULL)
);

CREATE UNIQUE INDEX qris_checkouts_one_active
  ON qris_checkouts(account_id) WHERE order_id IS NULL;
