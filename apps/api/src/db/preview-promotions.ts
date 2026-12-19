// Disposable PGlite databases only. No startup migration against external databases.
export const PROMOTIONS_DDL = `
  CREATE TABLE promotions (
    id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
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
`;
