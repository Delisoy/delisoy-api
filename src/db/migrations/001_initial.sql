CREATE TABLE categories (
  name text PRIMARY KEY CHECK (length(name) BETWEEN 1 AND 80),
  position integer NOT NULL DEFAULT 0
);

CREATE TABLE products (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 100),
  name text NOT NULL CHECK (length(name) BETWEEN 1 AND 160),
  short_name text NOT NULL,
  description text NOT NULL,
  category text NOT NULL REFERENCES categories(name),
  price integer NOT NULL CHECK (price >= 0),
  image text,
  badge text,
  tag text,
  customization jsonb NOT NULL CHECK (jsonb_typeof(customization) = 'object'),
  active boolean NOT NULL DEFAULT true,
  position integer NOT NULL DEFAULT 0
);

-- Small configuration documents, not application-wide blobs.
CREATE TABLE settings (
  key text PRIMARY KEY,
  value jsonb NOT NULL
);

CREATE TABLE vouchers (
  code text PRIMARY KEY,
  title text NOT NULL,
  description text NOT NULL,
  discount integer NOT NULL CHECK (discount >= 0),
  minimum integer NOT NULL CHECK (minimum >= 0),
  active boolean NOT NULL DEFAULT true
);

-- External verified identity subject. No local password/login system assumed.
CREATE TABLE customers (
  id text PRIMARY KEY CHECK (length(id) BETWEEN 1 AND 200),
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE loyalty (
  customer_id text PRIMARY KEY REFERENCES customers(id),
  beans integer NOT NULL DEFAULT 0 CHECK (beans >= 0),
  stamps integer NOT NULL DEFAULT 0 CHECK (stamps >= 0)
);

CREATE SEQUENCE order_number_seq START 1043 MAXVALUE 2821109907455;
CREATE SEQUENCE queue_number_seq START 13;

CREATE TABLE orders (
  id text PRIMARY KEY,
  customer_id text NOT NULL REFERENCES customers(id),
  queue_number bigint NOT NULL DEFAULT nextval('queue_number_seq') UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  status text NOT NULL DEFAULT 'Confirmed'
    CHECK (status IN ('Confirmed', 'Preparing', 'Ready', 'Completed')),
  type text NOT NULL CHECK (type IN ('Pickup', 'Delivery')),
  contact text NOT NULL,
  address text,
  note text,
  subtotal integer NOT NULL CHECK (subtotal >= 0),
  discount integer NOT NULL CHECK (discount >= 0 AND discount <= subtotal),
  packaging integer NOT NULL CHECK (packaging >= 0),
  tax integer NOT NULL CHECK (tax >= 0),
  delivery integer NOT NULL CHECK (delivery >= 0),
  total integer NOT NULL CHECK (total = subtotal - discount + packaging + tax + delivery),
  reward_beans integer NOT NULL CHECK (reward_beans >= 0),
  rewards_granted boolean NOT NULL DEFAULT false
);
CREATE INDEX orders_customer_date_idx ON orders(customer_id, created_at DESC, id);
CREATE INDEX orders_status_date_idx ON orders(status, created_at DESC, id);

CREATE TABLE order_items (
  id uuid PRIMARY KEY,
  order_id text NOT NULL REFERENCES orders(id),
  position integer NOT NULL CHECK (position >= 0),
  -- custom-bowl is virtual; product snapshots outlive catalog changes.
  product_id text NOT NULL,
  name text NOT NULL,
  image text,
  summary text NOT NULL,
  unit_price integer NOT NULL CHECK (unit_price >= 0),
  quantity integer NOT NULL CHECK (quantity BETWEEN 1 AND 99),
  selection jsonb NOT NULL CHECK (jsonb_typeof(selection) = 'object'),
  UNIQUE (order_id, position)
);

CREATE TABLE reward_grants (
  order_id text PRIMARY KEY REFERENCES orders(id),
  customer_id text NOT NULL REFERENCES customers(id),
  beans integer NOT NULL CHECK (beans >= 0),
  created_at timestamptz NOT NULL DEFAULT now()
);
