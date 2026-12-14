-- Exportacoes de customers/data_request, visiveis so pelo service role.

CREATE TABLE IF NOT EXISTS nuvemshop_privacy_exports (
  id BIGSERIAL PRIMARY KEY,
  store_id TEXT NOT NULL,
  request_id TEXT,
  customer_id TEXT,
  sessions JSONB NOT NULL DEFAULT '[]'::jsonb,
  measurements JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_nuvemshop_privacy_exports_store
  ON nuvemshop_privacy_exports (store_id, created_at DESC);

ALTER TABLE nuvemshop_privacy_exports ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON TABLE nuvemshop_privacy_exports FROM anon, authenticated;
