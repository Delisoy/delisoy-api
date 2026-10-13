CREATE TABLE accounts (
  id uuid PRIMARY KEY,
  email text NOT NULL UNIQUE,
  name text NOT NULL,
  phone text NOT NULL DEFAULT '',
  password_hash text NOT NULL,
  role text NOT NULL DEFAULT 'user' CHECK (role IN ('user', 'admin'))
);
CREATE TABLE sessions (
  token_hash text PRIMARY KEY,
  account_id uuid NOT NULL REFERENCES accounts(id),
  expires_at timestamptz NOT NULL
);
CREATE INDEX sessions_expiry_idx ON sessions(expires_at);
ALTER TABLE products ADD COLUMN options jsonb NOT NULL DEFAULT '{}';
ALTER TABLE products ADD COLUMN available boolean NOT NULL DEFAULT true;
ALTER TABLE orders DROP CONSTRAINT orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('Confirmed','Preparing','Ready','Completed','Cancelled'));
ALTER TABLE orders ADD COLUMN source text NOT NULL DEFAULT 'Preorder' CHECK (source IN ('Preorder','App_Onsite','Cashier'));
ALTER TABLE orders ADD COLUMN payment text NOT NULL DEFAULT 'Unpaid' CHECK (payment IN ('Unpaid','Paid'));
ALTER TABLE orders ADD COLUMN method text NOT NULL DEFAULT 'QRIS' CHECK (method IN ('QRIS','Cash'));
ALTER TABLE orders ADD COLUMN paid_at timestamptz;
ALTER TABLE orders ADD COLUMN paid_by text;
ALTER TABLE orders ADD COLUMN cancellation_reason text;
ALTER TABLE orders ADD COLUMN request_key uuid;
ALTER TABLE orders ADD COLUMN request_hash text;
CREATE UNIQUE INDEX orders_request_key_idx ON orders(customer_id, request_key);
CREATE TABLE audit_events (
  id uuid PRIMARY KEY,
  actor text NOT NULL,
  text text NOT NULL,
  date timestamptz NOT NULL DEFAULT now()
);
INSERT INTO settings(key,value) VALUES ('event', '{"name":"Delisoy Campus Bazaar","location":"Campus bazaar · Delisoy booth","date":"","pickup":"Collect during bazaar hours","deadline":"","period":"Preorder_Open","paymentDeadline":"Confirm payment at the bazaar booth.","qrisImage":"","merchantName":"Delisoy"}') ON CONFLICT DO NOTHING;
INSERT INTO products(id,name,short_name,description,category,price,image,customization,options)
SELECT 'custom-bowl','Build Your Bowl','Build Your Bowl','A bowl made your way','Soy Pudding',0,'/images/products/soy-pudding.png',
jsonb_build_object('temperature','Warm','defaultBase','pudding','bases',value->'bowlBases','toppings',value->'toppings'),
'{"sugarLevels":[0,25,50,75,100],"defaultSugar":50,"temperatures":["Cold","Warm"],"iceLevels":[],"defaultIce":null,"maxToppings":4}'::jsonb
FROM settings WHERE key='customization' AND EXISTS(SELECT 1 FROM categories WHERE name='Soy Pudding') ON CONFLICT DO NOTHING;
