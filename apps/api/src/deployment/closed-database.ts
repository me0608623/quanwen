import { VOUCHER_DDL } from "./voucher-stock";
import { LAUNCH_DDL } from "./launch-tables";
import { MEMBER_DDL } from "./member-tables";
import { INTAKE_DDL } from "./intake";
import { createHash } from "node:crypto";
import { Pool } from "pg";
import { operations } from "../common/operations";
import { watchPool } from "../common/watch-pool";
import type { PreviewExecutor } from "./preview-postgres";
import { seats } from "./closed-seats";

export async function closedTables(db: PreviewExecutor) {
  await db.exec(`
    CREATE TABLE beta_seats (
      label text PRIMARY KEY, kind text NOT NULL, digest text UNIQUE NOT NULL,
      user_id uuid UNIQUE REFERENCES users(id), activated timestamptz, revoked timestamptz,
      expires timestamptz NOT NULL DEFAULT now() + interval '14 days'
    );
    CREATE TABLE beta_feedback (
      id bigint GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
      label text NOT NULL REFERENCES beta_seats(label), body text NOT NULL,
      created timestamptz NOT NULL DEFAULT now()
    );
    REVOKE ALL ON beta_seats, beta_feedback FROM PUBLIC;
  `);
  await db.exec(INTAKE_DDL);
  await db.exec(MEMBER_DDL);
  await db.exec(LAUNCH_DDL);
  await db.exec(VOUCHER_DDL);
  const cohort =
    process.env.NODE_ENV === "test"
      ? seats.map(([label, kind]) => [
          label,
          kind,
          createHash("sha256")
            .update("local-test-only-" + label)
            .digest("hex"),
        ])
      : seats;
  const rows = cohort.map(([label, kind, hash]) => {
    if (
      !/^[a-z]+-\d\d$/.test(label) ||
      !/^[a-z]+$/.test(kind) ||
      !/^[a-f0-9]{64}$/.test(hash)
    )
      throw Error("Invalid seat");
    return `('${label}','${kind}','${hash}')`;
  });
  await db.exec(
    "INSERT INTO beta_seats(label,kind,digest) VALUES " + rows.join(","),
  );
}

// Pin the deployment to the backed-up Neon database. Direct connections retain
// their search_path. No fallback to public, even if the new schema is missing.
export async function connectClosed(
  setup: (db: PreviewExecutor) => Promise<void>,
) {
  const url = new URL(process.env.DATABASE_URL!);
  const host = url.hostname.replace("-pooler.", ".");
  const database = decodeURIComponent(url.pathname.slice(1));
  const fingerprint = createHash("sha256")
    .update(host + "/" + database)
    .digest("hex");
  if (
    !host.endsWith(".neon.tech") ||
    !database ||
    fingerprint !== process.env.QW_BACKED_UP_DB ||
    process.env.USE_PG_MEM === "true" ||
    process.env.NODE_ENV !== "production"
  )
    throw Error("Closed database identity mismatch");
  const pool = new Pool({
    host,
    port: 5432,
    database,
    user: decodeURIComponent(url.username),
    password: decodeURIComponent(url.password),
    ssl: { rejectUnauthorized: true },
    max: 6,
    connectionTimeoutMillis: 15000,
    onConnect: async (c) => {
      await c.query("SET search_path TO qw_closed_v1");
    },
  });
  // Handle idle client disconnects (including server suspension). The next
  // acquisition is a fresh health signal, never a reason to replay a write.
  watchPool(pool, operations, () => Math.round(process.memoryUsage.rss() / 1048576));
  const c = await pool.connect();
  try {
    await c.query("BEGIN");
    await c.query("SELECT pg_advisory_xact_lock(hashtext('qw_closed_v1'))");
    if (
      !(await c.query("SELECT to_regnamespace('qw_closed_v1') AS present"))
        .rows[0].present
    ) {
      await c.query("CREATE SCHEMA qw_closed_v1");
      await c.query("REVOKE ALL ON SCHEMA qw_closed_v1 FROM PUBLIC");
      await setup({ exec: (q) => c.query(q), query: (q) => c.query(q) });
    }
    const check = await c.query(
      `SELECT current_schema() AS name, count(*)::int AS n FROM qw_closed_v1.beta_seats
       WHERE NOT (label ~ '^guest-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$'
         AND kind IN ('surveyor','respondent') AND user_id IS NOT NULL AND activated IS NOT NULL)`,
    );
    if (
      check.rows[0].name !== "qw_closed_v1" ||
      check.rows[0].n !== seats.length
    )
      throw Error("Unexpected closed schema");
    await c.query(INTAKE_DDL);
    await c.query(MEMBER_DDL);
    await c.query(LAUNCH_DDL);
    await c.query(VOUCHER_DDL);
    await c.query("COMMIT");
    return pool;
  } catch (error) {
    await c.query("ROLLBACK");
    throw error;
  } finally {
    c.release();
  }
}
