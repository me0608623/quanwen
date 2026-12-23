import { sql } from 'drizzle-orm';
import { surveyResponses } from './schema';

// Use only on connections initialized with PREVIEW_REWARDS_DDL.
export const legacyEvidence = sql<string | null>`(SELECT evidence FROM preview_reward_checks
  WHERE response_id=${surveyResponses.id})`;

// Only the seven synthetic responses from the original preview seed are
// in scope. Never infer a payment from a status, date, or amount alone.
export const REWARD_TABLES = `
  CREATE TABLE IF NOT EXISTS preview_reward_checks (
    response_id uuid PRIMARY KEY REFERENCES survey_responses(id) ON DELETE CASCADE,
    amount integer NOT NULL CHECK (amount>0),
    evidence text NOT NULL CHECK (evidence IN ('linked','missing','payee_mismatch','conflict')),
    receipt_id uuid UNIQUE REFERENCES transactions(id),
    checked_at timestamptz NOT NULL DEFAULT now(),
    CHECK ((evidence='linked')=(receipt_id IS NOT NULL))
  );

  -- Append-only investigation trail. Neither state is payment authority.
  CREATE TABLE IF NOT EXISTS preview_hold_reviews (
    response_id uuid NOT NULL REFERENCES preview_reward_checks(response_id),
    step smallint NOT NULL CHECK (step IN (1,2)),
    reviewer uuid NOT NULL REFERENCES users(id),
    evidence text NOT NULL CHECK (evidence IN ('missing','conflict','payee_mismatch')),
    amount integer NOT NULL CHECK (amount>0),
    recorded_at timestamptz NOT NULL DEFAULT clock_timestamp(),
    PRIMARY KEY (response_id,step)
  );
  REVOKE ALL ON preview_hold_reviews FROM PUBLIC;

`;
export const PREVIEW_REWARDS_DDL = `${REWARD_TABLES}
  -- This known opening credit belongs to the first delivery survey only.
  -- Require its original identity, beneficiary, note, date and both postings.
  -- This operation never creates a transaction or changes a wallet.
  UPDATE transactions t SET related_survey_id=r.survey_id, related_response_id=r.id
  FROM survey_responses r JOIN surveys s ON s.id=r.survey_id
  WHERE r.id='aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa01'
    AND r.respondent_id='11111111-1111-1111-1111-111111111111'
    AND r.survey_id='33333333-3333-4333-8333-333333333301'
    AND r.status='rewarded' AND s.reward_mode='fixed' AND s.reward_points=30
    AND t.id='55555555-5555-5555-5555-555555555501'
    AND t.type='reward_in' AND t.status='success' AND t.amount=30
    AND t.user_id=r.respondent_id AND t.note='完成問卷：大學生外送習慣調查'
    AND t.related_response_id IS NULL AND t.related_survey_id IS NULL
    AND abs(extract(epoch FROM t.completed_at - r.submitted_at)) < 300
    AND NOT EXISTS (SELECT 1 FROM transactions other WHERE other.related_response_id=r.id
      OR (other.id<>t.id AND other.user_id=t.user_id AND other.type='reward_in'
        AND other.amount=t.amount AND other.related_response_id IS NULL))
    AND NOT EXISTS (SELECT 1 FROM preview_reward_checks WHERE response_id=r.id)
    AND (SELECT count(*)=2 AND
      count(*) FILTER (WHERE account_name='escrow_ecpay' AND debit_amount=30 AND credit_amount=0)=1 AND
      count(*) FILTER (WHERE account_name='wallet_' || t.user_id::text AND debit_amount=0 AND credit_amount=30)=1
      FROM journal_entries WHERE transaction_id=t.id);

  WITH cases AS (
    SELECT * FROM (VALUES
      ('01','11111111-1111-1111-1111-111111111111','01',30),
      ('03','99999999-9999-9999-9999-999999999902','02',50),
      ('11','99999999-9999-9999-9999-999999999903','01',30),
      ('12','99999999-9999-9999-9999-999999999904','01',30),
      ('13','99999999-9999-9999-9999-999999999905','01',30),
      ('14','99999999-9999-9999-9999-999999999906','01',30),
      ('15','99999999-9999-9999-9999-999999999907','01',30)
    ) AS seed(suffix,payee,survey,amount)
  )
  INSERT INTO preview_reward_checks (response_id,amount,evidence,receipt_id)
  SELECT r.id,c.amount,CASE
    WHEN t.id IS NOT NULL THEN 'linked'
    WHEN r.respondent_id<>c.payee::uuid OR r.survey_id<>('33333333-3333-4333-8333-3333333333'||c.survey)::uuid
      OR s.reward_points<>c.amount OR r.status<>'rewarded'
      OR EXISTS (SELECT 1 FROM transactions x WHERE x.related_response_id=r.id)
      OR c.suffix='01' THEN 'conflict'
    WHEN c.suffix='03' AND EXISTS (SELECT 1 FROM transactions x
      WHERE x.id='55555555-5555-5555-5555-555555555502' AND x.type='reward_in' AND x.status='success'
        AND x.amount=c.amount AND x.user_id<>r.respondent_id) THEN 'payee_mismatch'
    ELSE 'missing' END, t.id
  FROM cases c JOIN survey_responses r ON r.id=('aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaa'||c.suffix)::uuid
  JOIN surveys s ON s.id=r.survey_id
  LEFT JOIN transactions t ON t.related_response_id=r.id AND t.related_survey_id=s.id
    AND t.user_id=r.respondent_id AND t.amount=c.amount AND t.type='reward_in' AND t.status='success'
    AND t.completed_at IS NOT NULL AND (SELECT sum(credit_amount-debit_amount)
      FROM journal_entries WHERE transaction_id=t.id AND account_name='wallet_'||t.user_id::text)=t.amount
    AND (SELECT sum(credit_amount-debit_amount) FROM journal_entries WHERE transaction_id=t.id)=0
  ON CONFLICT (response_id) DO NOTHING;

  -- Retire a stale retry, including an abandoned lease, without paying it.
  UPDATE recovery_jobs j SET state=CASE WHEN c.evidence='linked' THEN 'done' ELSE 'manual' END,
    reason=CASE WHEN c.evidence='linked' THEN 'legacy_linked' ELSE 'legacy_hold' END,
    lease=NULL,updated_at=now()
  FROM preview_reward_checks c WHERE j.kind='reward' AND j.ref=c.response_id::text
    AND j.state IN ('ready','running');
`;
