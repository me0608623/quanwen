import { eq, and, sql } from 'drizzle-orm';
import { surveys } from '../db/schema';

// Keep the deadline check in the same statement as the quota change.
// The scheduler may not have closed an expired survey yet.
const beforeDeadline = sql`(${surveys.expiresAt} IS NULL OR ${surveys.expiresAt} > now())
  AND (${surveys.autoCloseAt} IS NULL OR ${surveys.autoCloseAt} > now())
  AND (${surveys.autoCloseAfterN} IS NULL OR ${surveys.completedCount} < ${surveys.autoCloseAfterN})`;

export const canReceive = and(
  eq(surveys.status, 'published'), beforeDeadline,
  sql`${surveys.completedCount} < ${surveys.targetCount}`,
);

// SET expressions see the count before the decrement. Only a full survey
// can be reopened. Manual, scheduled and drawn closures stay closed.
export const releaseQuota = {
  completedCount: sql`GREATEST(${surveys.completedCount} - 1, 0)`,
  status: sql`CASE WHEN ${surveys.status} = 'closed'
    AND ${surveys.completedCount} = ${surveys.targetCount}
    AND ${surveys.lotteryDrawnAt} IS NULL AND ${beforeDeadline}
    THEN 'published'::survey_status ELSE ${surveys.status} END`,
};
