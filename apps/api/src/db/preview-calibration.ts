export const CALIBRATION_DDL = `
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
 CREATE TABLE IF NOT EXISTS calibration_limits(
   model text PRIMARY KEY, retry_at timestamptz NOT NULL, consecutive int NOT NULL
 );
 CREATE TABLE IF NOT EXISTS preview_report_requests(
   request_key text PRIMARY KEY, lease uuid NOT NULL, expires_at timestamptz NOT NULL,
   report_slot text, report_time timestamptz
 );
 CREATE INDEX IF NOT EXISTS preview_report_expiry ON preview_report_requests(expires_at);
 REVOKE ALL ON calibration_labels, calibration_batches, calibration_limits, preview_report_requests FROM PUBLIC;
`;
