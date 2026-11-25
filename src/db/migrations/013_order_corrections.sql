CREATE TABLE order_corrections (
  order_id text NOT NULL REFERENCES orders(id),
  revision text NOT NULL,
  actor text NOT NULL,
  reason text NOT NULL CHECK (length(reason) BETWEEN 3 AND 200),
  before_state jsonb NOT NULL,
  after_state jsonb NOT NULL,
  removed jsonb NOT NULL,
  qris_received integer CHECK (qris_received >= 0),
  created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
  PRIMARY KEY (order_id, revision)
);
