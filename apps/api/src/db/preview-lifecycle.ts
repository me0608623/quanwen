// Record only committed transitions, including scheduler and reviewer changes.
// No INSERT trigger: restoring existing surveys must not manufacture events.
export const LIFECYCLE_DDL = `
CREATE TABLE IF NOT EXISTS preview_survey_transitions (
  seq bigserial PRIMARY KEY,
  survey_id uuid NOT NULL REFERENCES surveys(id) ON DELETE CASCADE,
  previous text NOT NULL, current_status text NOT NULL,
  completed integer NOT NULL, target integer NOT NULL,
  changed_at timestamptz NOT NULL DEFAULT clock_timestamp()
);
CREATE INDEX IF NOT EXISTS preview_transitions_recent ON preview_survey_transitions(survey_id,seq DESC);
REVOKE ALL ON preview_survey_transitions FROM PUBLIC;
CREATE OR REPLACE FUNCTION record_survey_transition() RETURNS trigger
LANGUAGE plpgsql SET search_path FROM CURRENT AS $$
BEGIN
  INSERT INTO preview_survey_transitions(survey_id,previous,current_status,completed,target)
    VALUES(NEW.id, OLD.status::text, NEW.status::text,NEW.completed_count,NEW.target_count);
  RETURN NEW;
END $$;
DROP TRIGGER IF EXISTS preview_status_change ON surveys;
CREATE TRIGGER preview_status_change AFTER UPDATE OF status ON surveys
  FOR EACH ROW WHEN (OLD.status IS DISTINCT FROM NEW.status)
  EXECUTE FUNCTION record_survey_transition();
`;
