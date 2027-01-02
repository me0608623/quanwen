// Additive only. Run after validating the closed schema, under its startup lock.
export const MEMBER_DDL = `
CREATE TABLE IF NOT EXISTS member_sessions (
 id uuid PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id), version timestamptz NOT NULL,
 device varchar(80) NOT NULL, created timestamptz NOT NULL DEFAULT now(),
 expires timestamptz NOT NULL DEFAULT now()+interval '12 hours', revoked timestamptz,
 warning boolean NOT NULL DEFAULT false, acknowledged timestamptz
);
CREATE INDEX IF NOT EXISTS member_session_owner ON member_sessions(user_id,created DESC);
CREATE TABLE IF NOT EXISTS member_identities (
 provider text NOT NULL CHECK(provider IN ('google','line')), subject_digest text NOT NULL,
 user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
 linked_at timestamptz NOT NULL DEFAULT now(), confirmed_at timestamptz, last_login timestamptz,
 PRIMARY KEY (provider,subject_digest), UNIQUE (user_id,provider)
);
CREATE TABLE IF NOT EXISTS member_oauth_flows (
 proof_digest text PRIMARY KEY, state text UNIQUE, nonce text, verifier text,
 provider text NOT NULL CHECK(provider IN ('google','line')),
 role text NOT NULL CHECK(role IN ('surveyor','respondent')), survey uuid,
 bind_session uuid REFERENCES member_sessions(id) ON DELETE CASCADE, subject_digest text,
 expires timestamptz NOT NULL DEFAULT now()+interval '5 minutes'
);
ALTER TABLE member_oauth_flows ADD COLUMN IF NOT EXISTS intent text;
CREATE TABLE IF NOT EXISTS member_social_checks (
 sid uuid PRIMARY KEY REFERENCES member_sessions(id) ON DELETE CASCADE,
 provider text NOT NULL, expires timestamptz NOT NULL
);
CREATE TABLE IF NOT EXISTS member_contacts (
 user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
 digest text UNIQUE NOT NULL, destination text NOT NULL, proof text NOT NULL, attempts integer NOT NULL DEFAULT 0,
 expires timestamptz NOT NULL
);
REVOKE ALL ON member_contacts,member_social_checks FROM PUBLIC;
CREATE INDEX IF NOT EXISTS member_flow_expiry ON member_oauth_flows(expires);
REVOKE ALL ON member_identities,member_oauth_flows FROM PUBLIC;
CREATE TABLE IF NOT EXISTS member_cases (
 id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES users(id),
 kind text NOT NULL CHECK(kind IN ('self','suspend','appeal','restore','decline')),
 created timestamptz NOT NULL DEFAULT now(), resolved timestamptz
);
CREATE UNIQUE INDEX IF NOT EXISTS one_open_appeal ON member_cases(user_id)
 WHERE kind='appeal' AND resolved IS NULL;
CREATE TABLE IF NOT EXISTS member_limits (
 bucket text PRIMARY KEY, until_at timestamptz NOT NULL, hits integer NOT NULL
);
CREATE TABLE IF NOT EXISTS member_mail (
 digest text PRIMARY KEY, user_id uuid NOT NULL REFERENCES users(id),
 purpose text NOT NULL CHECK(purpose IN ('verify','reset')), sealed text,
 created timestamptz NOT NULL DEFAULT now(), expires timestamptz NOT NULL,
 due timestamptz NOT NULL DEFAULT now(), attempts int NOT NULL DEFAULT 0,
 state text NOT NULL DEFAULT 'queued' CHECK(state IN ('queued','sending','sent','failed','obsolete')),
 status integer, lease uuid
);
CREATE INDEX IF NOT EXISTS member_mail_due ON member_mail(due) WHERE state IN ('queued','sending');
CREATE INDEX IF NOT EXISTS member_mail_usage ON member_mail(created);
CREATE OR REPLACE FUNCTION review_member(subject uuid, decision text) RETURNS boolean
  LANGUAGE plpgsql SECURITY INVOKER AS $review$
BEGIN
  IF decision IS NULL OR decision NOT IN ('suspend','restore','decline') THEN RETURN false; END IF;
  PERFORM 1 FROM users u WHERE u.id=subject AND u.deleted_at IS NULL AND (u.password_hash IS NOT NULL OR EXISTS (
    SELECT 1 FROM member_identities mi WHERE mi.user_id=u.id AND mi.confirmed_at IS NOT NULL))
    AND u.role IN ('surveyor','respondent') AND NOT EXISTS (SELECT 1 FROM beta_seats b WHERE b.user_id=u.id)
    AND u.status::text=CASE WHEN decision='suspend' THEN 'active' ELSE 'suspended' END FOR UPDATE;
  IF NOT FOUND THEN RETURN false; END IF;
  IF decision <> 'suspend' THEN
    UPDATE member_cases SET resolved=now() WHERE user_id=subject AND kind='appeal' AND resolved IS NULL;
    IF NOT FOUND THEN RETURN false; END IF;
  END IF;
  IF decision <> 'decline' THEN
    UPDATE users SET status=CASE WHEN decision='restore' THEN 'active'::user_status ELSE 'suspended'::user_status END,
      role_selected_at=clock_timestamp(),updated_at=now(),email_verification_token=NULL,email_verification_expires_at=NULL,
      password_reset_token=NULL,password_reset_expires_at=NULL WHERE id=subject;
    UPDATE member_sessions SET revoked=now() WHERE user_id=subject AND revoked IS NULL;
  END IF;
  INSERT INTO member_cases(user_id,kind) VALUES(subject,decision);
  RETURN true;
END $review$;
REVOKE ALL ON FUNCTION review_member(uuid,text) FROM PUBLIC;
REVOKE ALL ON member_sessions,member_limits,member_cases,member_mail FROM PUBLIC;
`;
