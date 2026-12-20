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
    ADD COLUMN IF NOT EXISTS visible_count integer,
    ADD COLUMN IF NOT EXISTS reminded_until bigint,
    ADD COLUMN IF NOT EXISTS reminded_at timestamptz;
  CREATE TABLE IF NOT EXISTS draft_reminder_settings (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    owner_hash text UNIQUE NOT NULL,
    enabled boolean NOT NULL DEFAULT true,
    lead_minutes integer NOT NULL DEFAULT 120 CHECK (lead_minutes IN (15,30,60,120,360,720)),
    repeat_minutes integer NOT NULL DEFAULT 0 CHECK (repeat_minutes IN (0,15,30,60,120) AND repeat_minutes < lead_minutes)
  );
  CREATE UNIQUE INDEX IF NOT EXISTS draft_notice_per_survey
    ON notifications(user_id, (metadata->>'surveyId')) WHERE metadata->>'kind'='draft_expiry';
  -- Enrol active pre-upgrade member drafts without resolving anonymous identities.
  INSERT INTO draft_reminder_settings(user_id,owner_hash)
    SELECT DISTINCT u.id,f.owner_hash FROM fill_drafts f
    JOIN users u ON f.owner_hash=encode(sha256(convert_to(u.id::text,'UTF8')),'hex')
    WHERE f.payload IS NOT NULL AND f.expires_at>now()
    ON CONFLICT DO NOTHING;
  CREATE INDEX IF NOT EXISTS fill_drafts_owner ON fill_drafts(owner_hash,updated_at DESC)
    WHERE payload IS NOT NULL;
  CREATE INDEX IF NOT EXISTS fill_drafts_expiry ON fill_drafts(expires_at);
  CREATE UNIQUE INDEX IF NOT EXISTS fill_drafts_code ON fill_drafts(survey_id, code_hash)
    WHERE code_hash IS NOT NULL;
`;
