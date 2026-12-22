export const CALIBRATION_METADATA_DDL = `
 CREATE TABLE IF NOT EXISTS calibration_labels(
   revision text NOT NULL, sample integer NOT NULL, label text NOT NULL CHECK(label IN ('valid','invalid','uncertain')),
   reviewer uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE, created_at timestamptz NOT NULL DEFAULT now(),
   PRIMARY KEY(revision,sample)
 );
 CREATE TABLE IF NOT EXISTS calibration_batches(
   revision text NOT NULL, model text NOT NULL, batch integer NOT NULL,
   attempts integer NOT NULL, retry_at timestamptz NOT NULL, results jsonb,
   PRIMARY KEY(revision,model,batch)
 );
 ALTER TABLE calibration_batches ADD COLUMN IF NOT EXISTS partial_results jsonb;
 CREATE TABLE IF NOT EXISTS calibration_limits(
   model text PRIMARY KEY, retry_at timestamptz NOT NULL, consecutive int NOT NULL
 );
 CREATE TABLE IF NOT EXISTS calibration_spot_checks(
   response_id uuid PRIMARY KEY, policy text NOT NULL, reviewer uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
   label text NOT NULL CHECK(label IN ('valid','invalid','uncertain')), created_at timestamptz NOT NULL DEFAULT now()
 );
 REVOKE ALL ON calibration_spot_checks FROM PUBLIC;
 CREATE TABLE IF NOT EXISTS preview_report_requests(
   request_key text PRIMARY KEY, lease uuid NOT NULL, expires_at timestamptz NOT NULL,
   report_slot text, report_time timestamptz
 );
 CREATE INDEX IF NOT EXISTS preview_report_expiry ON preview_report_requests(expires_at);
 REVOKE ALL ON calibration_labels, calibration_batches, calibration_limits, preview_report_requests FROM PUBLIC;
`;

export const CALIBRATION_DDL = CALIBRATION_METADATA_DDL + `
 DO $$ BEGIN
   IF to_regclass('survey_ai_reports') IS NOT NULL THEN
     CREATE TABLE IF NOT EXISTS preview_report_history (
       id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
       parent uuid NOT NULL REFERENCES survey_ai_reports(id) ON DELETE CASCADE,
       generated_at timestamptz NOT NULL, payload jsonb NOT NULL,
       UNIQUE(parent,generated_at)
     );
     REVOKE ALL ON preview_report_history FROM PUBLIC;
   END IF;
   IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='calibration_spot_checks'::regclass AND conname='spot_response_fk') THEN
     ALTER TABLE calibration_spot_checks ADD CONSTRAINT spot_response_fk FOREIGN KEY(response_id)
       REFERENCES survey_responses(id) ON DELETE CASCADE;
   END IF;
 END $$;
`;
