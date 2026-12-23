// Both the preview monitor and the transaction check the same evidence. Only
// fixed-reward contracts have a survey_budget_lock. A historical opening
// balance is not a paired award and must not be counted as a funded contract.
export const inconsistentAwards = (scope: 'all' | 'one') => `
  WITH funded AS (
    SELECT s.id, s.surveyor_id, s.reward_points FROM surveys s
    WHERE ${scope === 'one' ? 's.id = candidate.id AND' : ''}
      EXISTS (SELECT FROM transactions l WHERE l.related_survey_id=s.id
        AND l.metadata->>'event'='survey_budget_lock')
  ), postings AS (
    SELECT t.id, t.related_response_id AS rid, f.id AS sid, t.type, t.amount,
      (t.user_id IS DISTINCT FROM CASE WHEN t.type='reward_in' THEN r.respondent_id ELSE f.surveyor_id END
        OR r.survey_id IS DISTINCT FROM f.id OR t.amount<=0
        OR (t.type='reward_in' AND t.amount<>f.reward_points)
        OR coalesce(sum(j.debit_amount),0)<>t.amount OR coalesce(sum(j.credit_amount),0)<>t.amount
        OR coalesce(sum(j.credit_amount) FILTER (WHERE j.account_name=CASE t.type
          WHEN 'reward_in' THEN 'wallet_'||r.respondent_id::text
          WHEN 'reward_out' THEN 'reward_payable' ELSE 'platform_revenue' END),0)<>t.amount
        OR coalesce(sum(j.debit_amount) FILTER (WHERE CASE WHEN t.type='reward_out'
          THEN j.account_name IN ('survey_escrow','wallet_'||f.surveyor_id::text)
          ELSE j.account_name='reward_payable' END),0)<>t.amount) AS broken
    FROM funded f JOIN transactions t ON t.related_survey_id=f.id
    LEFT JOIN survey_responses r ON r.id=t.related_response_id
    LEFT JOIN journal_entries j ON j.transaction_id=t.id
    WHERE t.status='success' AND t.type IN ('reward_in','reward_out','platform_fee')
    GROUP BY t.id,f.id,f.surveyor_id,f.reward_points,r.survey_id,r.respondent_id
  )
  SELECT 1 FROM postings GROUP BY sid,rid HAVING bool_or(broken)
    OR count(*) FILTER (WHERE type='reward_in')<>1 OR count(*) FILTER (WHERE type='reward_out')<>1
    OR count(*) FILTER (WHERE type='platform_fee')>1
    OR sum(CASE WHEN type='reward_out' THEN amount ELSE -amount END)<>0
`;
