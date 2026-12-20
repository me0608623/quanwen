// Disposable PGlite databases only. No startup migration against external databases.
export const PROMOTIONS_DDL = `
  CREATE TABLE promotion_enterprises (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    name text NOT NULL, registration text NOT NULL, registration_key text NOT NULL,
    contact text NOT NULL, website text NOT NULL,
    status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected','revoked')),
    reason text, reviewer_id uuid REFERENCES users(id), reviewed_at timestamptz,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK (reviewer_id IS NULL OR reviewer_id <> owner_id)
  );
  CREATE UNIQUE INDEX enterprise_open ON promotion_enterprises(owner_id) WHERE status IN ('pending','approved');
  CREATE UNIQUE INDEX enterprise_approved ON promotion_enterprises(registration_key) WHERE status='approved';
  CREATE TABLE promotions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    enterprise_id uuid NOT NULL REFERENCES promotion_enterprises(id),
    budget integer NOT NULL CHECK (budget > 0), unit_price integer NOT NULL CHECK (unit_price > 0),
    targeting jsonb,
    spent integer NOT NULL DEFAULT 0 CHECK (spent BETWEEN 0 AND budget),
    brand text NOT NULL, headline text NOT NULL, copy text NOT NULL,
    survey_id uuid REFERENCES surveys(id) ON DELETE CASCADE,
    url text,
    placement text NOT NULL CHECK (placement IN ('list','complete','both')),
    daily_limit integer NOT NULL CHECK (daily_limit BETWEEN 1 AND 3),
    active boolean NOT NULL DEFAULT false, deliveries integer NOT NULL DEFAULT 0,
    created_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((survey_id IS NULL) <> (url IS NULL))
  );
  CREATE INDEX promotions_owner_idx ON promotions(owner_id);
  CREATE TABLE promotion_caps (
    viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    campaign_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
    day date NOT NULL, count integer NOT NULL CHECK (count BETWEEN 1 AND 3),
    PRIMARY KEY(viewer_id, campaign_id)
  );
  CREATE TABLE promotion_events (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    campaign_id uuid NOT NULL REFERENCES promotions(id) ON DELETE CASCADE,
    viewer_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    placement text NOT NULL CHECK (placement IN ('list','complete')),
    served_at timestamptz NOT NULL DEFAULT now(),
    viewed_at timestamptz, clicked_at timestamptz, billed_day date,
    cost integer NOT NULL DEFAULT 0 CHECK (cost >= 0),
    CHECK (clicked_at IS NULL OR viewed_at IS NOT NULL),
    CHECK ((cost = 0) = (billed_day IS NULL))
  );
  CREATE UNIQUE INDEX promotion_daily_charge ON promotion_events(campaign_id, viewer_id, billed_day);
  CREATE INDEX promotion_clicks ON promotion_events(viewer_id, clicked_at);
`;
