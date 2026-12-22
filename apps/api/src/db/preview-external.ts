// Applied exclusively by the isolated preview and PGlite initializers.
export const EXTERNAL_DDL = `
  CREATE TABLE IF NOT EXISTS external_stock_baseline (
    item_id uuid PRIMARY KEY, expected bigint NOT NULL, recorded_at timestamptz NOT NULL DEFAULT now()
  );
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
  CREATE TABLE IF NOT EXISTS external_reports (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign uuid NOT NULL REFERENCES external_campaigns(id) ON DELETE CASCADE,
    revision text NOT NULL, requested text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    scope text NOT NULL, advice jsonb, snapshot jsonb
  );
  CREATE UNIQUE INDEX IF NOT EXISTS external_report_lock ON external_reports(campaign,revision,requested)
    WHERE advice IS NULL;
  CREATE INDEX IF NOT EXISTS external_report_recent ON external_reports(campaign,created_at DESC);
  CREATE TABLE IF NOT EXISTS external_probe_limits(model text PRIMARY KEY, last_run timestamptz NOT NULL);
  REVOKE ALL ON external_reports, external_probe_limits FROM PUBLIC;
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
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS prefill_key text;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS sheet boolean NOT NULL DEFAULT false;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS archived_form_id text;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS research boolean NOT NULL DEFAULT false;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS grant_at timestamptz;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS grant_expires timestamptz;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS grant_notified boolean NOT NULL DEFAULT false;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS sync_pages int NOT NULL DEFAULT 0;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS sync_rows int NOT NULL DEFAULT 0;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS form_outline jsonb;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS audit_result jsonb;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS audited_at timestamptz;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS browser_hash text;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS review_state text;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS review_reason text;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS review_ref text;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS review_at timestamptz;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS appeal text;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS decision text;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS reviewer uuid;
  CREATE UNIQUE INDEX IF NOT EXISTS external_review_once ON external_tickets(campaign,review_ref) WHERE review_ref IS NOT NULL;
  CREATE INDEX IF NOT EXISTS external_recent_member ON external_tickets(member,verified_at) WHERE verified_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS external_due_audit ON external_campaigns(audited_at);
  CREATE INDEX IF NOT EXISTS external_device ON external_tickets(browser_hash,issued_at);
  CREATE TABLE IF NOT EXISTS external_samples(
    campaign uuid NOT NULL REFERENCES external_campaigns(id), receipt text NOT NULL,
    ticket uuid REFERENCES external_tickets(id), cells jsonb NOT NULL,
    ordinal bigserial NOT NULL,manual boolean NOT NULL,
    PRIMARY KEY(campaign,receipt)
  );
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS platform_review boolean NOT NULL DEFAULT false;
  ALTER TABLE external_tickets ADD COLUMN IF NOT EXISTS approve_after timestamptz;
  CREATE INDEX IF NOT EXISTS external_history ON external_tickets(member,verified_at);
  CREATE INDEX IF NOT EXISTS external_device_time ON external_tickets(browser_hash,issued_at) WHERE browser_hash IS NOT NULL;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS review_all boolean NOT NULL DEFAULT false;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS source_layout jsonb;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS source_scan uuid;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS last_scan timestamptz;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS sync_failures integer NOT NULL DEFAULT 0;
  ALTER TABLE external_campaigns ADD COLUMN IF NOT EXISTS source_status jsonb;
  CREATE TABLE IF NOT EXISTS external_sync_log(
    id bigserial PRIMARY KEY,campaign uuid NOT NULL REFERENCES external_campaigns(id) ON DELETE CASCADE,
    observed_at timestamptz NOT NULL DEFAULT now(), summary jsonb NOT NULL
  );
  CREATE INDEX IF NOT EXISTS external_sync_recent ON external_sync_log(campaign,id DESC);
  CREATE TABLE IF NOT EXISTS external_day_books(
    day date PRIMARY KEY, totals jsonb NOT NULL, checked_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE TABLE IF NOT EXISTS external_review_alerts(
    ticket uuid REFERENCES external_tickets(id) ON DELETE CASCADE, stage text NOT NULL,
    created_at timestamptz NOT NULL DEFAULT now(), PRIMARY KEY(ticket,stage)
  );
  CREATE INDEX IF NOT EXISTS external_recent_payment ON external_tickets(paid_at) WHERE paid_at IS NOT NULL;
  CREATE INDEX IF NOT EXISTS external_book_time ON journal_entries(created_at);
  REVOKE ALL ON external_review_alerts,external_day_books FROM PUBLIC;
  CREATE TABLE IF NOT EXISTS external_observations(
    campaign uuid NOT NULL REFERENCES external_campaigns(id) ON DELETE CASCADE,
    receipt text NOT NULL, snapshot text NOT NULL, scan uuid, altered boolean NOT NULL DEFAULT false,
    missing boolean NOT NULL DEFAULT false, PRIMARY KEY(campaign,receipt)
  );
  ALTER TABLE external_observations ADD COLUMN IF NOT EXISTS source_row int;
  ALTER TABLE external_observations ADD COLUMN IF NOT EXISTS claim_tag text;
  ALTER TABLE external_observations ADD COLUMN IF NOT EXISTS issue uuid;
  ALTER TABLE external_observations ADD COLUMN IF NOT EXISTS issue_kind text;
  ALTER TABLE external_observations ADD COLUMN IF NOT EXISTS detected_at timestamptz;
  ALTER TABLE external_observations ADD COLUMN IF NOT EXISTS seen_at timestamptz;
  CREATE UNIQUE INDEX IF NOT EXISTS external_issue_id ON external_observations(issue) WHERE issue IS NOT NULL;
  CREATE INDEX IF NOT EXISTS external_claim_tags ON external_observations(campaign,claim_tag) WHERE claim_tag IS NOT NULL;
  REVOKE ALL ON external_sync_log,external_observations FROM PUBLIC;
  REVOKE ALL ON external_campaigns,external_tickets,external_consent,external_samples FROM PUBLIC;
`;
