import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, randomBytes } from 'node:crypto';
import { inArray, sql } from 'drizzle-orm';
import { DB, type AppDb, type DbExecutor } from '../db';
import { wallets, journalEntries, transactions } from '../db/schema';
import { acceptedResponse } from '../wallet/reward-eligibility';

export const BONUS = 20;
const LIMIT = 10;
const deviceKey = (token: string) =>
  createHash('sha256')
    .update('referral-browser-v1|' + token)
    .digest('hex');
function mailbox(email: string) {
  const [name, host] = email.toLowerCase().split('@');
  return /^(gmail|googlemail)\.com$/.test(host)
    ? name.split('+')[0].replaceAll('.', '') + '@gmail.com'
    : email.toLowerCase();
}
const memberReady = sql`u.status='active' AND u.role='respondent' AND u.deleted_at IS NULL
  AND u.email_verified AND u.email NOT LIKE '%@guest.quanwen.local' AND u.email NOT LIKE '%@%.placeholder'
  AND coalesce(p.suspended_until,now())<=now()`;

async function member(tx: DbExecutor, user: string) {
  const {
    rows: [row],
  } = await tx.execute<{ email: string; fresh: boolean }>(sql`SELECT u.email,
  (u.created_at>now()-interval '14 days' AND NOT EXISTS(
    SELECT 1 FROM survey_responses WHERE respondent_id=u.id AND status<>'in_progress')) AS fresh
  FROM users u JOIN respondent_profiles p ON p.user_id=u.id WHERE u.id=${user} AND ${memberReady}`);
  if (!row) throw new ForbiddenException('限已驗證信箱且可正常接案的填答會員。');
  return row;
}
async function remember(tx: DbExecutor, user: string, key: string) {
  await tx.execute(sql`INSERT INTO referral_devices (user_id,device_key) VALUES (${user},${key})
    ON CONFLICT(user_id,device_key) DO UPDATE SET seen_at=now()`);
}

@Injectable()
export class Referrals {
  private readonly logger = new Logger(Referrals.name);
  constructor(@Inject(DB) private readonly db: AppDb) {}
  async summary(user: string) {
    const {
      rows: [state],
    } = await this.db.execute<{
      code: string | null;
      eligible: boolean;
      fresh: boolean;
      joined: string | null;
      expiresAt: Date | null;
      recent: number;
      pending: number;
      paid: number;
      earned: number;
    }>(sql`SELECT c.code, (${memberReady} AND p.id IS NOT NULL) AS eligible,
    (u.created_at>now()-interval '14 days' AND NOT EXISTS(SELECT 1 FROM survey_responses WHERE respondent_id=u.id AND status<>'in_progress')) AS fresh,
    CASE WHEN r.paid_at IS NOT NULL THEN 'paid' WHEN r.expires_at<=now() THEN 'expired' WHEN r.id IS NOT NULL THEN 'waiting' END AS joined,
    r.expires_at AS "expiresAt",
    (SELECT count(*)::int FROM referrals i WHERE i.inviter=u.id AND i.created_at>now()-interval '30 days') AS recent,
    (SELECT count(*)::int FROM referrals i WHERE i.inviter=u.id AND i.paid_at IS NULL AND i.expires_at>now()) AS pending,
    (SELECT count(*)::int FROM referrals i WHERE i.inviter=u.id AND i.paid_at IS NOT NULL) AS paid,
    (SELECT coalesce(sum(amount),0)::int FROM referrals i WHERE i.inviter=u.id AND i.paid_at IS NOT NULL) AS earned
    FROM users u LEFT JOIN respondent_profiles p ON p.user_id=u.id LEFT JOIN referral_codes c ON c.user_id=u.id
    LEFT JOIN referrals r ON r.invitee=u.id WHERE u.id=${user}`);
    return { ...state, bonus: BONUS, limit: LIMIT };
  }
  async issue(user: string, token: string) {
    await this.db.transaction(async (tx) => {
      await member(tx, user);
      await remember(tx, user, deviceKey(token));
      await tx.execute(sql`INSERT INTO referral_codes(user_id,code) VALUES(${user},${randomBytes(6).toString('hex').toUpperCase()})
       ON CONFLICT(user_id) DO NOTHING`);
    });
    return this.summary(user);
  }
  async join(user: string, token: string, code: string) {
    const key = deviceKey(token);
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw-referrals-join'))`);
      const {
        rows: [ref],
      } = await tx.execute<{ user_id: string }>(
        sql`SELECT user_id FROM referral_codes WHERE code=${code} FOR UPDATE`,
      );
      if (!ref) throw new BadRequestException('找不到邀請碼，請核對後再試。');
      const owner = ref.user_id;
      if (owner === user) throw new BadRequestException('無法使用自己的邀請碼。');
      const me = await member(tx, user);
      if (!me.fresh) throw new BadRequestException('限註冊 14 天內、尚未送出問卷的新會員。');
      const friend = await member(tx, owner);
      const {
        rows: [blocked],
      } = await tx.execute(sql`SELECT 1 WHERE
       EXISTS(SELECT 1 FROM referral_devices WHERE user_id=${owner} AND device_key=${key} AND seen_at>now()-interval '30 days')
       OR EXISTS(SELECT 1 FROM referrals WHERE inviter=${user} OR invitee=${user})
       OR (SELECT count(*) FROM referrals WHERE inviter=${owner} AND created_at>now()-interval '30 days')>=${LIMIT}`);
      if (blocked || mailbox(friend.email) === mailbox(me.email))
        throw new ConflictException('無法綁定。請確認未重複邀請、使用不同裝置且好友還有名額。');
      const result = await tx.execute(sql`INSERT INTO referrals(inviter,invitee,device_key,amount)
       VALUES (${owner},${user},${key},${BONUS}) ON CONFLICT DO NOTHING RETURNING id`);
      if (!result.rows.length) throw new ConflictException('這個帳號或裝置已使用過邀請碼。');
      await remember(tx, user, key);
    });
    return this.summary(user);
  }

  async settle(id: string) {
    return this.db.transaction(async (tx) => {
      const {
        rows: [r],
      } = await tx.execute<{
        inviter: string;
        invitee: string;
        amount: number;
      }>(sql`SELECT inviter,invitee,amount FROM referrals
     WHERE id=${id} AND paid_at IS NULL FOR UPDATE`);
      if (!r) return false;
      const {
        rows: [answer],
      } = await tx.execute<{ id: string }>(sql`SELECT survey_responses.id FROM survey_responses
     JOIN surveys s ON s.id=survey_responses.survey_id JOIN referrals f ON f.invitee=survey_responses.respondent_id
     WHERE f.id=${id} AND s.type='standard' AND s.external_url IS NULL AND s.surveyor_id NOT IN(f.inviter,f.invitee)
       AND submitted_at>=f.created_at AND submitted_at<f.expires_at AND ${acceptedResponse}
       AND (s.reward_mode<>'fixed' OR s.reward_points=0 OR EXISTS(SELECT 1 FROM transactions t
         WHERE t.related_response_id=survey_responses.id AND t.user_id=f.invitee AND t.type='reward_in' AND t.status='success'))
       AND NOT EXISTS(SELECT 1 FROM referral_devices d WHERE d.user_id=f.inviter AND d.device_key=f.device_key AND d.seen_at>f.created_at-interval '30 days')
       AND (SELECT count(*) FROM users u JOIN respondent_profiles p ON p.user_id=u.id
         WHERE u.id IN (f.inviter,f.invitee) AND ${memberReady})=2
     ORDER BY submitted_at,survey_responses.id LIMIT 1 FOR UPDATE OF survey_responses`);
      if (!answer) return false;
      const recipients = [r.inviter, r.invitee].sort();
      await tx
        .insert(wallets)
        .values(recipients.map((userId) => ({ userId })))
        .onConflictDoNothing();
      await tx
        .select({ id: wallets.id })
        .from(wallets)
        .where(inArray(wallets.userId, recipients))
        .orderBy(wallets.userId)
        .for('update');
      const now = new Date();
      for (const userId of recipients) {
        const [credit] = await tx
          .insert(transactions)
          .values({
            type: 'reward_in',
            userId,
            status: 'success',
            amount: r.amount,
            externalProvider: 'growth_referral',
            externalRef: id + (userId === r.inviter ? ':host' : ':new'),
            completedAt: now,
            note: userId === r.inviter ? '邀請好友完成首次有效填答' : '好友邀請首答獎勵',
          })
          .returning({ id: transactions.id });
        await tx.insert(journalEntries).values([
          { transactionId: credit.id, accountName: 'platform_adjustment', debitAmount: r.amount },
          { transactionId: credit.id, accountName: 'wallet_' + userId, creditAmount: r.amount },
        ]);
      }
      await tx
        .update(wallets)
        .set({ cashBalance: sql`cash_balance+${r.amount}`, version: sql`version+1`, updatedAt: now })
        .where(inArray(wallets.userId, recipients));
      await tx.execute(sql`UPDATE referrals SET paid_at=now(),response_id=${answer.id} WHERE id=${id}`);
      return true;
    });
  }

  @Cron('*/1 * * * *')
  async recover() {
    if (process.env.QUANWEN_PREVIEW !== '1' && process.env.USE_PG_MEM !== 'true') return;
    const { rows } = await this.db.execute<{ id: string }>(sql`WITH batch AS (
    SELECT f.id FROM referrals f WHERE paid_at IS NULL AND next_attempt_at<=now()
    AND EXISTS(SELECT 1 FROM survey_responses WHERE respondent_id=f.invitee AND submitted_at>=f.created_at
       AND submitted_at<f.expires_at AND ${acceptedResponse}) ORDER BY next_attempt_at,f.created_at LIMIT 100 FOR UPDATE SKIP LOCKED
    ) UPDATE referrals r SET next_attempt_at=now()+interval '1 minute' FROM batch WHERE batch.id=r.id RETURNING r.id`);
    for (const item of rows)
      try {
        await this.settle(item.id);
      } catch {
        this.logger.warn('邀請獎勵結算待重試');
      }
  }
}
