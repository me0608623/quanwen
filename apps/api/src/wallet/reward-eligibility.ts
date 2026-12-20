import { sql } from 'drizzle-orm';
import { surveys, surveyResponses } from '../db/schema';

// A provisional slot is not yet an entitlement. Appeals use 'rewarded'.
export const rewardEligible = sql`${surveys.rewardMode} = 'fixed' AND ${surveys.rewardPoints} > 0 AND (
  ${surveyResponses.status} = 'rewarded' OR
  (${surveyResponses.status} = 'submitted' AND (
    ${surveyResponses.qualityBreakdown} @> '{"manuallyApproved":true}'::jsonb OR
    (${surveyResponses.qualityScore} IS NOT NULL AND ${surveyResponses.qualityBreakdown}->>'status' = 'passed')
  ))
)`;

// A creator may have several surveys using the same wallet. Each can only
// spend or release its own net journal balance.
export const surveyEscrow = (surveyId: string) => sql<number>`(
  SELECT COALESCE(sum(j.credit_amount - j.debit_amount), 0)::int
  FROM journal_entries j JOIN transactions t ON j.transaction_id = t.id
  WHERE t.related_survey_id = ${surveyId} AND j.account_name = 'survey_escrow'
)`;
