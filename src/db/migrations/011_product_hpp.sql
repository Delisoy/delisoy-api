ALTER TABLE finance_hpp DROP CONSTRAINT finance_hpp_cost_key_effective_on_key;
ALTER TABLE finance_hpp ADD COLUMN components jsonb;
ALTER TABLE finance_hpp ADD COLUMN inactive boolean NOT NULL DEFAULT false;
ALTER TABLE finance_hpp ADD CONSTRAINT finance_hpp_components_array CHECK (components IS NULL OR jsonb_typeof(components) = 'array');
CREATE INDEX finance_hpp_latest_idx ON finance_hpp (cost_key,effective_on DESC,created_at DESC,id DESC);
