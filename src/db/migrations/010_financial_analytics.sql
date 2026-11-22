CREATE TABLE finance_events (
  id uuid PRIMARY KEY,
  name text NOT NULL CHECK (length(name) BETWEEN 2 AND 80),
  event_date date NOT NULL,
  active boolean NOT NULL DEFAULT false
);
CREATE UNIQUE INDEX finance_one_active_event ON finance_events (active) WHERE active;

ALTER TABLE orders ADD COLUMN finance_event_id uuid REFERENCES finance_events(id);
ALTER TABLE orders ADD COLUMN completed_at timestamptz;
ALTER TABLE orders ADD COLUMN finance_verified_by text;
ALTER TABLE orders ADD COLUMN finance_evidence text;
ALTER TABLE checkout_drafts ADD COLUMN finance_event_id uuid REFERENCES finance_events(id);
ALTER TABLE order_items ADD COLUMN finance_components jsonb CHECK (jsonb_typeof(finance_components) = 'array');
ALTER TABLE order_items ADD COLUMN finance_costs jsonb CHECK (jsonb_typeof(finance_costs) = 'array');
CREATE INDEX finance_completed_idx ON orders (completed_at, finance_event_id) WHERE status = 'Completed' AND payment = 'Paid';

CREATE TABLE finance_hpp (
  id uuid PRIMARY KEY,
  cost_key text NOT NULL,
  effective_on date NOT NULL,
  amount integer NOT NULL CHECK (amount BETWEEN 0 AND 100000000),
  included text[] NOT NULL DEFAULT '{}',
  evidence text NOT NULL CHECK (length(evidence) BETWEEN 2 AND 300),
  actor text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (cost_key, effective_on)
);

CREATE TABLE finance_expenses (
  id uuid PRIMARY KEY,
  event_id uuid REFERENCES finance_events(id),
  spent_on date NOT NULL,
  category text NOT NULL CHECK (category IN ('Booth rental','Transportation','Equipment and supplies','Payment processing fees','Marketing','Utilities','Packaging','Other operational expenses')),
  description text NOT NULL CHECK (length(description) BETWEEN 2 AND 160),
  amount integer NOT NULL CHECK (amount BETWEEN 1 AND 2147483647),
  notes text NOT NULL DEFAULT '',
  revision integer NOT NULL DEFAULT 1,
  deleted_at timestamptz
);
CREATE INDEX finance_expenses_date_idx ON finance_expenses (spent_on, event_id) WHERE deleted_at IS NULL;
CREATE TABLE finance_expense_reviews (
  scope text PRIMARY KEY,
  reviewed_by text NOT NULL,
  reviewed_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE finance_adjustments (
  id uuid PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  posted_on date NOT NULL,
  kind text NOT NULL CHECK (kind IN ('Refund', 'Sales adjustment')),
  merchandise integer NOT NULL CHECK (merchandise >= 0),
  packaging integer NOT NULL CHECK (packaging >= 0),
  tax integer NOT NULL CHECK (tax >= 0),
  delivery integer NOT NULL CHECK (delivery >= 0),
  evidence text NOT NULL CHECK (length(evidence) BETWEEN 2 AND 300),
  actor text NOT NULL,
  UNIQUE (order_id, evidence),
  CHECK (merchandise > 0 OR packaging > 0 OR tax > 0 OR delivery > 0)
);
CREATE INDEX finance_adjustments_date_idx ON finance_adjustments (posted_on);
CREATE INDEX finance_adjustments_order_date_idx ON finance_adjustments (order_id, posted_on);
