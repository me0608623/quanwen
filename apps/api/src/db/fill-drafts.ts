// Installed only by the isolated preview and in-memory test bootstraps.
export const FILL_DRAFTS_DDL = `
  CREATE TABLE IF NOT EXISTS fill_drafts (
    survey_id uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    owner_hash text NOT NULL,
    scope text NOT NULL,
    revision uuid NOT NULL,
    payload text,
    updated_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL,
    code_hash text,
    transfer text,
    code_until timestamptz,
    PRIMARY KEY(survey_id, owner_hash)
  );
  ALTER TABLE fill_drafts ADD COLUMN IF NOT EXISTS answered_count integer,
    ADD COLUMN IF NOT EXISTS visible_count integer;
  CREATE INDEX IF NOT EXISTS fill_drafts_owner ON fill_drafts(owner_hash,updated_at DESC)
    WHERE payload IS NOT NULL;
  CREATE INDEX IF NOT EXISTS fill_drafts_expiry ON fill_drafts(expires_at);
  CREATE UNIQUE INDEX IF NOT EXISTS fill_drafts_code ON fill_drafts(survey_id, code_hash)
    WHERE code_hash IS NOT NULL;
`;
