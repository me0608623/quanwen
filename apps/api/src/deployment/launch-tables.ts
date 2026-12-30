// Install under the closed schema startup lock. No staff account is seeded.
export const LAUNCH_DDL = `
CREATE TABLE IF NOT EXISTS member_features (
 name text PRIMARY KEY CHECK(name IN ('mutual','rewards','merchant','analysis')),
 enabled boolean NOT NULL DEFAULT true
);
INSERT INTO member_features(name) VALUES ('mutual'),('rewards'),('merchant'),('analysis') ON CONFLICT DO NOTHING;
CREATE TABLE IF NOT EXISTS member_staff (
 user_id uuid PRIMARY KEY REFERENCES users(id),
 scope text NOT NULL CHECK(scope IN ('owner','reviewer','support')),
 secret bytea NOT NULL CHECK(octet_length(secret)=20), last_step bigint,
 sid uuid REFERENCES member_sessions(id), until_at timestamptz, disabled boolean NOT NULL DEFAULT false
);
CREATE TABLE IF NOT EXISTS member_tickets (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('grant','support','report')),
 survey_id uuid REFERENCES surveys(id), body text NOT NULL,
 created timestamptz NOT NULL DEFAULT now(), reply text, resolved timestamptz,
 CHECK((kind='report')=(survey_id IS NOT NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS open_member_ticket ON member_tickets(user_id,kind) WHERE resolved IS NULL;
CREATE INDEX IF NOT EXISTS ticket_history ON member_tickets(user_id,created DESC);
CREATE TABLE IF NOT EXISTS member_marks (
 user_id uuid REFERENCES users(id),survey_id uuid REFERENCES surveys(id),
 mark text CHECK(mark IN ('saved','later','hidden')),PRIMARY KEY(user_id,survey_id)
);
CREATE TABLE IF NOT EXISTS member_holds (
 survey_id uuid PRIMARY KEY REFERENCES surveys(id), created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS member_audit (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), actor uuid NOT NULL REFERENCES users(id),
 action text NOT NULL, subject text NOT NULL, reason text NOT NULL,
 state text NOT NULL DEFAULT 'started' CHECK(state IN ('started','done','failed')),
 created timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE member_audit ADD COLUMN IF NOT EXISTS initial_score integer;
ALTER TABLE member_audit ADD COLUMN IF NOT EXISTS appealed boolean;
ALTER TABLE member_audit ADD COLUMN IF NOT EXISTS revision text;
CREATE INDEX IF NOT EXISTS recent_actions ON member_audit(created DESC);
CREATE TABLE IF NOT EXISTS member_checks (
 day date PRIMARY KEY, checked timestamptz NOT NULL DEFAULT now(), signals int NOT NULL
);
CREATE TABLE IF NOT EXISTS member_alerts (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('shared','reciprocal','velocity','journal','balance')),
 magnitude int NOT NULL, created timestamptz NOT NULL DEFAULT now(), seen timestamptz NOT NULL DEFAULT now(),
 resolved timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS open_coin_alert ON member_alerts(user_id,kind) WHERE resolved IS NULL;
REVOKE ALL ON member_checks,member_alerts,member_features,member_staff,member_tickets,member_marks,member_holds,member_audit FROM PUBLIC;
`;
