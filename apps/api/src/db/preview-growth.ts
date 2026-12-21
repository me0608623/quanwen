// Applied only after the preview identity guard, or to the in-memory database.
export const GROWTH_DDL = `
-- First task-list visit and one exact-day return flag, never a browsing log.
CREATE TABLE IF NOT EXISTS task_visitors (
  member_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  first_day date NOT NULL, returned boolean NOT NULL DEFAULT false
);
CREATE INDEX IF NOT EXISTS task_visitors_day ON task_visitors(first_day);
CREATE TABLE IF NOT EXISTS task_journeys (
  member_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  survey_id uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  opened_at timestamptz NOT NULL, last_seen timestamptz NOT NULL,
  stage smallint NOT NULL CHECK(stage BETWEEN 0 AND 3),
  PRIMARY KEY(member_id,survey_id)
);
CREATE INDEX IF NOT EXISTS task_journeys_recent ON task_journeys(member_id,last_seen DESC);
CREATE INDEX IF NOT EXISTS task_journeys_opened ON task_journeys(opened_at);
-- A daily funnel per member and task. Only timestamps and allocation flags.
CREATE TABLE IF NOT EXISTS task_recommendations (
  member_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  survey_id uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  day date NOT NULL, source text NOT NULL CHECK(source IN ('personal','urgent','new','discovery','random')),
  fresh boolean NOT NULL, low boolean NOT NULL,
  placed_at timestamptz NOT NULL DEFAULT now(), seen_at timestamptz, clicked_at timestamptz, started_at timestamptz,
  PRIMARY KEY(member_id,survey_id,day)
);
CREATE INDEX IF NOT EXISTS task_picks_seen ON task_recommendations(seen_at,survey_id) WHERE seen_at IS NOT NULL;
CREATE INDEX IF NOT EXISTS task_picks_day ON task_recommendations(day);
CREATE TABLE IF NOT EXISTS referral_codes (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  code varchar(16) NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS referral_devices (
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_key text NOT NULL, seen_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY(user_id,device_key)
);
CREATE INDEX IF NOT EXISTS referral_device_seen ON referral_devices(device_key,seen_at);
CREATE TABLE IF NOT EXISTS referrals (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  inviter uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  invitee uuid UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  device_key text NOT NULL UNIQUE, created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
  response_id uuid UNIQUE REFERENCES survey_responses(id), paid_at timestamptz,
  amount int NOT NULL CHECK(amount>0),
  CHECK(inviter<>invitee),CHECK((paid_at IS NULL)=(response_id IS NULL))
);
ALTER TABLE referrals ADD COLUMN IF NOT EXISTS next_attempt_at timestamptz NOT NULL DEFAULT now();
CREATE INDEX IF NOT EXISTS referral_recovery ON referrals(next_attempt_at) WHERE paid_at IS NULL;
CREATE INDEX IF NOT EXISTS referrals_owner ON referrals(inviter,created_at);
CREATE TABLE IF NOT EXISTS lead_offers (
  survey_id uuid PRIMARY KEY REFERENCES merchant_campaigns(survey_id) ON DELETE CASCADE,
  enabled boolean NOT NULL DEFAULT false, updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS lead_consents (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  survey_id uuid NOT NULL REFERENCES merchant_campaigns(survey_id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  enterprise_id uuid NOT NULL REFERENCES promotion_enterprises(id) ON DELETE CASCADE,
  enterprise_name text NOT NULL, purpose text NOT NULL, version integer NOT NULL, contact_cipher text,
  created_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL DEFAULT now()+interval '30 days',
  contacted_at timestamptz, ended_at timestamptz, ended_by text,
  UNIQUE(survey_id,user_id), CHECK((ended_at IS NULL)=(contact_cipher IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS lead_merchant ON lead_consents(enterprise_id,expires_at) WHERE ended_at IS NULL;
CREATE TABLE IF NOT EXISTS line_challenges (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, token_hash text UNIQUE NOT NULL,
  expires_at timestamptz NOT NULL, peer_cipher text, pin_hash text, attempts int NOT NULL DEFAULT 0
);
CREATE TABLE IF NOT EXISTS line_subscriptions (
  user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
  peer_key text UNIQUE NOT NULL, peer_cipher text NOT NULL, linked_at timestamptz NOT NULL DEFAULT now(),
  topics jsonb NOT NULL DEFAULT '{}'::jsonb, since timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS line_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(), user_id uuid NOT NULL REFERENCES line_subscriptions(user_id) ON DELETE CASCADE,
  topic text NOT NULL, event_key text NOT NULL, due_at timestamptz NOT NULL DEFAULT now(), expires_at timestamptz NOT NULL,
  attempts int NOT NULL DEFAULT 0, state text NOT NULL DEFAULT 'ready', sent_at timestamptz,
  UNIQUE(user_id,topic,event_key)
);
CREATE INDEX IF NOT EXISTS line_ready ON line_outbox(due_at) WHERE state='ready';
`;
