import { memberMode } from '../deployment/member-mode';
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
  if (memberMode()) {
    if (!account) return sql`false`;
    // The owner may be in either workspace. A seat or the owner can never participate.
    return sql`(${ordinary} AND EXISTS (
      SELECT 1 FROM surveys ms JOIN users mu ON mu.id=ms.surveyor_id
      WHERE ms.id=${id} AND mu.id<>${account}
      AND (mu.password_hash IS NOT NULL OR EXISTS
        (SELECT 1 FROM member_identities mi WHERE mi.user_id=mu.id AND mi.confirmed_at IS NOT NULL)) AND mu.status='active' AND mu.deleted_at IS NULL
      AND NOT EXISTS (SELECT 1 FROM beta_seats bs WHERE bs.user_id=mu.id)))`;
  }
  if (!account) return ordinary;
  return sql`(${ordinary} OR EXISTS (
    SELECT FROM pilot_passes pp JOIN merchant_pilots mp ON mp.id=pp.pilot_id AND mp.survey_id=pp.survey_id
    JOIN promotion_enterprises pe ON pe.id=mp.enterprise_id
    WHERE pp.survey_id=${id} AND pp.tester_id=${account} AND pp.claimed_at IS NOT NULL
      AND pe.status='approved' AND mp.state='accepted'))`;
}
