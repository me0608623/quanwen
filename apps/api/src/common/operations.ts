import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { PoolWatch } from './pool-watch';

// Only transition names from the fixed enum enter logs. No request, SQL or error contents.
export const operations = new PoolWatch(event => {
  const msg = JSON.stringify({ msg: 'operations', event });
  if (event.endsWith(':on')) console.warn(msg);
  else console.info(msg);
});

// Invoked only after the closed owner check. Never expose job references or user IDs.
export async function serviceStatus(db: DbExecutor) {
  const snapshot = operations.snapshot();
  try {
    const jobs = (await db.execute<{late:number; manual:number; recovered:number}>(sql`
      SELECT count(*) FILTER (WHERE state IN ('running','ready')
        AND due_at < now() - interval '15 minutes')::int AS late,
        count(*) FILTER (WHERE state='manual')::int AS manual,
        count(*) FILTER (WHERE state='done' AND attempts>1 AND updated_at >= now()-interval '24 hours'
          AND reason IN ('reviewed','balanced','credited','recovered'))::int AS recovered
      FROM recovery_jobs WHERE state<>'done' OR updated_at>=now()-interval '24 hours'`)).rows[0];
    return { ...snapshot, jobs: jobs ?? null };
  } catch {
    return { ...snapshot, jobs: null };
  }
}
