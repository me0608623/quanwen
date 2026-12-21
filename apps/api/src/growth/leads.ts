import { pilotVisible } from '../responses/pilot-access';
import { ConflictException, Inject, Injectable, NotFoundException } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CryptoService } from '../common/crypto.service';
import { DB, type AppDb } from '../db';
import { acceptedResponse } from '../wallet/reward-eligibility';

export const PURPOSE = '僅供該企業於 30 天內聯絡一次，提供本次問卷相關的產品或優惠資訊。';
export const LeadInput = z
  .object({
    contact: z
      .string()
      .trim()
      .max(160)
      .refine(
        (s) => z.string().email().safeParse(s).success || /^09\d{8}$/.test(s),
        '請輸入電子郵件或 09 開頭的手機號碼',
      ),
    consent: z.literal(true),
    version: z.literal(1),
    enterprise: z.string().uuid(),
    name: z.string().trim().min(1).max(100),
  })
  .strict();
const valid = () => sql`${pilotVisible(null,sql`l.survey_id`)} AND l.ended_at IS NULL AND l.expires_at>now() AND l.enterprise_name=e.name AND e.status='approved'
 AND EXISTS (SELECT 1 FROM survey_responses WHERE respondent_id=l.user_id AND survey_id=l.survey_id AND ${acceptedResponse})`;

@Injectable()
export class Leads {
  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly crypto: CryptoService,
  ) {}
  async offer(user: string, survey: string) {
    const {
      rows: [offer],
    } = await this.db.execute(sql`SELECT e.id AS enterprise,e.name,
       l.id AS consent,l.expires_at AS "expiresAt",${acceptedResponse} AS eligible
     FROM survey_responses JOIN merchant_campaigns m ON m.survey_id=survey_responses.survey_id
     JOIN lead_offers o ON o.survey_id=m.survey_id AND o.enabled
     JOIN promotion_enterprises e ON m.enterprise_id=e.id AND e.status='approved'
     LEFT JOIN lead_consents l ON l.survey_id=m.survey_id AND l.user_id=${user}
     WHERE m.survey_id=${survey} AND ${pilotVisible(null,sql`m.survey_id`)} AND respondent_id=${user} AND e.owner_id<>${user}
       AND survey_responses.status IN ('submitted','rewarded','pending_review')
       AND (l.id IS NULL OR (l.ended_at IS NULL AND l.expires_at>now()))`);
    return { offer: offer ? { ...offer, version: 1, purpose: PURPOSE } : null };
  }
  async grant(user: string, survey: string, input: z.infer<typeof LeadInput>) {
    const cipher = this.crypto.encrypt(input.contact);
    const {
      rows: [created],
    } = await this.db.execute(sql`INSERT INTO lead_consents
    (survey_id,user_id,enterprise_id,enterprise_name,purpose,version,contact_cipher)
    SELECT m.survey_id,${user},e.id,e.name,${PURPOSE},1,${cipher}
    FROM merchant_campaigns m JOIN promotion_enterprises e ON m.enterprise_id=e.id
    JOIN lead_offers o ON o.survey_id=m.survey_id
    JOIN survey_responses ON survey_responses.survey_id=m.survey_id AND respondent_id=${user}
    WHERE m.survey_id=${survey} AND ${pilotVisible(null,sql`m.survey_id`)} AND o.enabled AND e.status='approved' AND e.id=${input.enterprise}
      AND e.name=${input.name} AND e.owner_id<>${user} AND ${acceptedResponse}
    FOR SHARE OF o,e,survey_responses
    ON CONFLICT(survey_id,user_id) DO NOTHING RETURNING id,expires_at AS "expiresAt"`);
    if (!created) throw new ConflictException('資格或企業設定已變更，或這份問卷已授權過。請重新整理。');
    return created;
  }
  async mine(user: string) {
    return (
      await this.db.execute(sql`SELECT id,enterprise_name AS name,purpose,created_at AS "createdAt",
     expires_at AS "expiresAt",contacted_at AS "contactedAt" FROM lead_consents
     WHERE user_id=${user} AND ended_at IS NULL AND expires_at>now() ORDER BY created_at DESC`)
    ).rows;
  }
  async withdraw(user: string, id: string) {
    await this.db.execute(sql`UPDATE lead_consents SET ended_at=now(),ended_by='member',contact_cipher=NULL
      WHERE user_id=${user} AND id=${id} AND ended_at IS NULL`);
    return { ok: true };
  }
  async campaigns(owner: string) {
    return (
      await this.db.execute(sql`SELECT s.id,s.title,coalesce(o.enabled,false) AS enabled,
     (SELECT count(*)::int FROM lead_consents l WHERE l.survey_id=s.id AND l.enterprise_id=e.id AND ${valid()}) AS total
    FROM merchant_campaigns m JOIN surveys s ON m.survey_id=s.id
    JOIN promotion_enterprises e ON e.id=m.enterprise_id
    LEFT JOIN lead_offers o ON o.survey_id=s.id
    WHERE e.status='approved' AND e.owner_id=${owner} AND s.surveyor_id=e.owner_id AND ${pilotVisible(null,sql`m.survey_id`)}
    ORDER BY s.published_at DESC`)
    ).rows;
  }
  async toggle(owner: string, survey: string, enabled: boolean) {
    const result = await this.db.execute(sql`INSERT INTO lead_offers(survey_id,enabled)
    SELECT m.survey_id,${enabled} FROM merchant_campaigns m JOIN promotion_enterprises e ON e.id=m.enterprise_id
      JOIN surveys s ON s.id=m.survey_id WHERE m.survey_id=${survey} AND ${pilotVisible(null,sql`m.survey_id`)} AND s.surveyor_id=${owner}
        AND e.status='approved' AND e.owner_id=${owner}
    ON CONFLICT(survey_id) DO UPDATE SET enabled=excluded.enabled,updated_at=now() RETURNING survey_id`);
    if (!result.rows.length) throw new NotFoundException('找不到可管理的品牌問卷。');
    return { enabled };
  }
  async list(owner: string, survey: string) {
    return (
      await this.db.execute(sql`SELECT l.id,l.created_at AS "createdAt",l.expires_at AS "expiresAt",
      l.contacted_at AS "contactedAt",l.purpose FROM lead_consents l
      JOIN promotion_enterprises e ON e.id=l.enterprise_id
      WHERE e.owner_id=${owner} AND l.survey_id=${survey} AND ${valid()} ORDER BY l.created_at DESC`)
    ).rows;
  }
  async manage(owner: string, id: string, action: 'reveal' | 'contacted' | 'remove') {
    return this.db.transaction(async (tx) => {
      const {
        rows: [row],
      } = await tx.execute<{
        contact_cipher: string;
        contacted_at: Date | null;
      }>(sql`SELECT l.contact_cipher,l.contacted_at
      FROM lead_consents l JOIN promotion_enterprises e ON e.id=l.enterprise_id
      WHERE e.owner_id=${owner} AND l.id=${id} AND ${valid()} FOR UPDATE OF l`);
      if (!row) throw new NotFoundException('找不到有效授權。');
      if (action === 'remove') {
        await tx.execute(
          sql`UPDATE lead_consents SET ended_at=now(),ended_by='merchant',contact_cipher=NULL WHERE id=${id}`,
        );
        return { ok: true };
      }
      if (row.contacted_at) throw new ConflictException('此授權已使用，請勿重複聯絡。');
      if (action === 'contacted') {
        await tx.execute(
          sql`UPDATE lead_consents SET contacted_at=now(),ended_at=now(),ended_by='contacted',contact_cipher=NULL WHERE id=${id}`,
        );
        return { ok: true };
      }
      return { contact: this.crypto.decrypt(row.contact_cipher) };
    });
  }
  @Cron('*/10 * * * *')
  async purge() {
    if (process.env.QUANWEN_PREVIEW !== '1' && process.env.USE_PG_MEM !== 'true') return;
    await this.db.execute(sql`UPDATE lead_consents SET ended_at=now(),ended_by='expired',contact_cipher=NULL
     WHERE ended_at IS NULL AND expires_at<=now()`);
    await this.db.execute(sql`DELETE FROM referral_devices WHERE seen_at<now()-interval '30 days'`);
  }
}
