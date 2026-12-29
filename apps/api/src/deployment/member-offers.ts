import { ForbiddenException } from '@nestjs/common';
import { blocked } from './coin-monitor';
import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { checkOffer, type Feature } from './launch-policy';

export async function featureFlags(db: DbExecutor, lock = false) {
  const rows = (
    await db.execute<{ name: Feature; enabled: boolean }>(
      sql`SELECT name,enabled FROM member_features ORDER BY name ${lock ? sql`FOR SHARE` : sql``}`,
    )
  ).rows;
  return Object.fromEntries(rows.map((row) => [row.name, row.enabled]));
}
export async function allowOffer(
  db: DbExecutor,
  user: string,
  data: Parameters<typeof checkOffer>[0],
  lock = false,
) {
  if (lock && data.rewardPoints && (await blocked(db, user, true)))
    throw new ForbiddenException('帳務待核對，暫停新增獎勵預算，請至會員服務聯繫營運人員');
  const flags = await featureFlags(db, lock);
  if (!checkOffer(data, (key) => flags[key] === true))
    throw new ForbiddenException('請確認站內問卷類型、獎勵與開放狀態');
  if (
    (data.type === 'mutual' || data.rewardPoints || data.isBrandSurvey) &&
    !(
      await db.execute(
        sql`SELECT id FROM users WHERE id=${user} AND email_verified AND status='active' AND deleted_at IS NULL`,
      )
    ).rows.length
  )
    throw new ForbiddenException('請先驗證信箱');
}
