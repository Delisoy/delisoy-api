ALTER TABLE orders ADD COLUMN status_before_cancellation text
  CHECK (status_before_cancellation IN ('AwaitingVerification', 'Confirmed', 'Preparing', 'Ready'));
