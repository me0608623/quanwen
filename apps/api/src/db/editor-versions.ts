export const EDITOR_VERSIONS_DDL = `
  CREATE TABLE IF NOT EXISTS editor_draft_versions (
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    scope text NOT NULL,
    survey_id uuid REFERENCES surveys(id) ON DELETE CASCADE,
    version int NOT NULL CHECK(version > 0),
    base_updated_at timestamptz,
    content jsonb NOT NULL,
    committed boolean NOT NULL DEFAULT false,
    saved_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (owner_id, scope, version),
    CHECK ((scope = 'new' AND survey_id IS NULL)
      OR (survey_id IS NOT NULL AND scope = survey_id::text))
  );
`;
