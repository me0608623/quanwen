import { sql, type SQL } from 'drizzle-orm';

export function pilotEnabled() {
  return process.env.QW_CLOSED_BETA === '1' || process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true';
}

// Missing identity deliberately means ordinary surveys only. Keep this predicate
// outside the shared form cache and repeat it at the transactional quota change.
export function pilotVisible(member?: string | SQL | null, id: SQL = sql`surveys.id`) {
  if (!pilotEnabled()) return sql`true`;
  const account = member && (typeof member !== 'string' || !member.startsWith('public:')) ? member : null;
  const ordinary = sql`NOT EXISTS (SELECT FROM merchant_pilots mp WHERE mp.survey_id=${id})`;
  if (!account) return ordinary;
  return sql`(${ordinary} OR EXISTS (
    SELECT FROM pilot_passes pp JOIN merchant_pilots mp ON mp.id=pp.pilot_id AND mp.survey_id=pp.survey_id
    JOIN promotion_enterprises pe ON pe.id=mp.enterprise_id
    WHERE pp.survey_id=${id} AND pp.tester_id=${account} AND pp.claimed_at IS NOT NULL
      AND pe.status='approved' AND mp.state='accepted'))`;
}
