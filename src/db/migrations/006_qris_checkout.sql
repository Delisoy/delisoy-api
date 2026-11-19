ALTER TABLE orders DROP CONSTRAINT orders_status_check;
ALTER TABLE orders ADD CONSTRAINT orders_status_check CHECK (status IN ('AwaitingVerification','Confirmed','Preparing','Ready','Completed','Cancelled'));
UPDATE orders SET status='AwaitingVerification' WHERE status='Confirmed' AND payment='Unpaid' AND method='QRIS';

CREATE TABLE checkout_drafts (
  id uuid PRIMARY KEY,
  owner text NOT NULL,
  quote jsonb NOT NULL,
  input jsonb NOT NULL,
  source text NOT NULL CHECK (source IN ('Preorder','App_Onsite')),
  payment_code text NOT NULL,
  merchant_name text NOT NULL,
  proof_file text,
  proof_uploaded_at timestamptz,
  order_id text REFERENCES orders(id),
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX checkout_drafts_owner_idx ON checkout_drafts(owner);
