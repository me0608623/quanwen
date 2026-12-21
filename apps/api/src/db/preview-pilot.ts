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
`;
