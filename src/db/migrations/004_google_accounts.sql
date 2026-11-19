-- Members can join with "Continue with Google": the account is keyed by Google's stable user id
-- and has no password of its own.
ALTER TABLE accounts ADD COLUMN google_sub text UNIQUE;
ALTER TABLE accounts ALTER COLUMN password_hash DROP NOT NULL;
