-- Customers upload a QRIS payment screenshot after ordering; staff confirm or reject it.
-- The image lives on disk (PROOF_DIR); the row only keeps its file name.
ALTER TABLE orders ADD COLUMN proof_file text;
ALTER TABLE orders ADD COLUMN proof_uploaded_at timestamptz;
-- Reason shown to the customer when staff reject a screenshot.
ALTER TABLE orders ADD COLUMN proof_note text;
