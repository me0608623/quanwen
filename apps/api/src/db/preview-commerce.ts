// Installed only in the disposable app or the checked, isolated preview schema.
export const COMMERCE_DDL = `
  ALTER TABLE surveys ADD COLUMN IF NOT EXISTS lottery_coin_amount integer;
  CREATE TABLE IF NOT EXISTS lottery_pools (
    survey_id uuid PRIMARY KEY REFERENCES surveys(id) ON DELETE RESTRICT,
    amount integer NOT NULL CHECK (amount BETWEEN 1 AND 10000),
    slots integer NOT NULL CHECK (slots BETWEEN 1 AND 1000),
    seed varchar(64) NOT NULL, commitment varchar(64) NOT NULL,
    opened_at timestamptz NOT NULL DEFAULT now(),
    paid integer, refunded integer, settled_at timestamptz,
    CHECK (settled_at IS NULL OR (paid IS NOT NULL AND refunded IS NOT NULL
      AND paid >= 0 AND refunded >= 0 AND paid + refunded = amount * slots))
  );
  CREATE TABLE IF NOT EXISTS merchant_campaigns (
    survey_id uuid PRIMARY KEY REFERENCES surveys(id) ON DELETE RESTRICT,
    enterprise_id uuid NOT NULL REFERENCES promotion_enterprises(id),
    created_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS merchant_owner_idx ON merchant_campaigns(enterprise_id);
  CREATE UNIQUE INDEX IF NOT EXISTS coupon_individual_code ON user_coupons(code)
    WHERE code ~ '^QW-[A-F0-9]{20}$';
  CREATE UNIQUE INDEX IF NOT EXISTS coupon_one_per_member ON user_coupons(survey_id,user_id)
    WHERE code ~ '^QW-[A-F0-9]{20}$';
  CREATE TABLE IF NOT EXISTS coupon_redemptions (
    coupon_id uuid PRIMARY KEY REFERENCES user_coupons(id) ON DELETE RESTRICT,
    enterprise_id uuid NOT NULL REFERENCES promotion_enterprises(id),
    operator_id uuid NOT NULL REFERENCES users(id),
    store text NOT NULL CHECK (length(store) BETWEEN 1 AND 60),
    visit text NOT NULL CHECK (visit IN ('new','returning','unknown')),
    redeemed_at timestamptz NOT NULL DEFAULT now()
  );
  CREATE INDEX IF NOT EXISTS merchant_redemptions_idx ON coupon_redemptions(enterprise_id,redeemed_at);
  ALTER TABLE respondent_profiles ADD COLUMN IF NOT EXISTS district varchar(20);
  ALTER TABLE promotions ADD COLUMN IF NOT EXISTS targeting jsonb;
`;
