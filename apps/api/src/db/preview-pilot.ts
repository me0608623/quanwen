// Run only after preview-commerce in the checked preview schema or a disposable database.
export const PILOT_DDL = `
  CREATE TABLE IF NOT EXISTS merchant_pilots (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    enterprise_id uuid NOT NULL REFERENCES promotion_enterprises(id) ON DELETE CASCADE,
    invited_by uuid REFERENCES users(id) ON DELETE SET NULL,
    state text NOT NULL DEFAULT 'invited' CHECK (state IN ('invited','accepted','declined','cancelled','expired','ended')),
    invited_at timestamptz NOT NULL DEFAULT now(),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
    accepted_at timestamptz,
    changed_at timestamptz NOT NULL DEFAULT now(),
    survey_id uuid UNIQUE REFERENCES surveys(id) ON DELETE SET NULL
  );
  CREATE UNIQUE INDEX IF NOT EXISTS pilot_live_enterprise ON merchant_pilots(enterprise_id)
    WHERE state IN ('invited','accepted');
  CREATE TABLE IF NOT EXISTS pilot_intents (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pilot_id uuid NOT NULL REFERENCES merchant_pilots(id) ON DELETE CASCADE,
    revision integer NOT NULL CHECK (revision > 0),
    choice text NOT NULL CHECK (choice IN ('yes','maybe','no')),
    reason text NOT NULL CHECK (length(reason) <= 240),
    follow_on date,
    submitted_at timestamptz NOT NULL DEFAULT now(),
    contacted_at timestamptz,
    contacted_by uuid REFERENCES users(id) ON DELETE SET NULL,
    UNIQUE(pilot_id,revision)
  );

  ALTER TABLE merchant_pilots ADD COLUMN IF NOT EXISTS template_version timestamptz;
  CREATE TABLE IF NOT EXISTS pilot_testers (
    user_id uuid PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    alias text NOT NULL UNIQUE
  );
  CREATE TABLE IF NOT EXISTS pilot_passes (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    pilot_id uuid NOT NULL REFERENCES merchant_pilots(id) ON DELETE CASCADE,
    survey_id uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
    tester_id uuid NOT NULL REFERENCES pilot_testers(user_id) ON DELETE CASCADE,
    digest text UNIQUE,
    expires_at timestamptz NOT NULL,
    claimed_at timestamptz,
    UNIQUE(survey_id,tester_id),
    CHECK((claimed_at IS NULL) = (digest IS NOT NULL))
  );
  CREATE INDEX IF NOT EXISTS passes_by_pilot ON pilot_passes(pilot_id);
  -- Even a scheduled publication or another editor must preserve the closed survey type.
  CREATE OR REPLACE FUNCTION guard_pilot_form() RETURNS trigger LANGUAGE plpgsql AS $$
  BEGIN
    IF EXISTS(SELECT FROM merchant_pilots WHERE survey_id=NEW.id)
      AND (NEW.type<>'standard' OR NEW.external_url IS NOT NULL OR NEW.reward_mode<>'fixed' OR NEW.is_brand_survey IS NOT TRUE)
    THEN RAISE EXCEPTION '試營運僅限站內固定獎勵品牌問卷' USING ERRCODE='23514';
    END IF;
    RETURN NEW;
  END $$;
  CREATE OR REPLACE TRIGGER guard_pilot_form BEFORE UPDATE OF type,external_url,reward_mode,is_brand_survey
    ON surveys FOR EACH ROW EXECUTE FUNCTION guard_pilot_form();
`;
