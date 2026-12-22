// Applied exclusively by the isolated preview and PGlite initializers.
export const EXTERNAL_DDL = `
  CREATE TABLE IF NOT EXISTS external_campaigns (
    id uuid PRIMARY KEY, owner_id uuid NOT NULL REFERENCES users(id),
    request_id uuid NOT NULL, UNIQUE(owner_id, request_id),
    title text NOT NULL, link text NOT NULL, mode text NOT NULL CHECK(mode IN ('fixed','draw')),
    amount int NOT NULL CHECK(amount BETWEEN 1 AND 1000),
    capacity int NOT NULL CHECK(capacity BETWEEN 1 AND 500),
    slots int NOT NULL CHECK(slots BETWEEN 1 AND capacity),
    seed text NOT NULL, commitment text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), deadline timestamptz NOT NULL,
    settled_at timestamptz, refunded int,
    google boolean NOT NULL, form_id text UNIQUE, question_id text, token_box text, grant_id uuid,
    last_sync timestamptz, next_sync timestamptz NOT NULL DEFAULT now(),
    sync_error text, lease uuid, lease_until timestamptz, cursor_token text,
    sync_start timestamptz, page_from timestamptz
  );
  CREATE INDEX IF NOT EXISTS external_due ON external_campaigns(next_sync) WHERE settled_at IS NULL;
  CREATE TABLE IF NOT EXISTS external_tickets (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign uuid NOT NULL REFERENCES external_campaigns(id), member uuid NOT NULL REFERENCES users(id),
    code text NOT NULL UNIQUE, issued_at timestamptz NOT NULL DEFAULT now(),
    receipt text, verified_at timestamptz, paid_at timestamptz,
    UNIQUE(campaign,member), UNIQUE(campaign,receipt),
    CHECK ((receipt IS NULL) = (verified_at IS NULL)),
    CHECK (paid_at IS NULL OR verified_at IS NOT NULL)
  );
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS statistics jsonb;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS counted_at timestamptz;
  CREATE TABLE IF NOT EXISTS external_consent (
    campaign uuid PRIMARY KEY REFERENCES external_campaigns(id), state_hash text NOT NULL UNIQUE,
    form_id text NOT NULL, expires_at timestamptz NOT NULL, verifier text NOT NULL
  );
  REVOKE ALL ON external_campaigns,external_tickets,external_consent FROM PUBLIC;
`;
