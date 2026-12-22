import { sql } from 'drizzle-orm';
import { surveyResponses } from '../db/schema';

// Merge inside the UPDATE so a concurrent human resolution cannot be erased.
// Preserve only attribution for the first AI decision, never duplicate free text.
export function auditHistory(next: unknown, merge = false) {
  const prior = sql`coalesce(${surveyResponses.qualityBreakdown}, '{}'::jsonb)`;
  const initial = sql`case
    when jsonb_typeof(${prior}->'initialAi') = 'object' then ${prior}->'initialAi'
    when ${prior}->>'originalVerdict' in ('passed','rejected','suspicious') and ${prior}->>'llmModel' is not null
      then jsonb_strip_nulls(jsonb_build_object(
        'originalVerdict', ${prior}->'originalVerdict', 'llmModel', ${prior}->'llmModel',
        'promptVersion', ${prior}->'promptVersion', 'policy', ${prior}->'policy',
        'secondReview', jsonb_build_object('outcome', ${prior} #> '{secondReview,outcome}')))
    else null end`;
  return sql`${merge ? prior : sql`'{}'::jsonb`} || (${JSON.stringify(next)}::jsonb - 'initialAi' - 'manuallyApproved' - 'reputationDebit')
      || jsonb_strip_nulls(jsonb_build_object('initialAi', ${initial},
        'manuallyApproved', ${prior}->'manuallyApproved', 'reputationDebit', ${prior}->'reputationDebit'))`;
}
