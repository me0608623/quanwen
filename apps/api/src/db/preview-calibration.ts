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
 REVOKE ALL ON calibration_labels, calibration_batches FROM PUBLIC;
`;
