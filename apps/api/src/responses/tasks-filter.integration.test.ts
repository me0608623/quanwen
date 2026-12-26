/**
 * Phase B+: /tasks category filter + category counts 整合測試
 */
import { describe, it, expect, beforeAll, beforeEach } from 'vitest';
import { FULL_SCHEMA_DDL } from '../test-helpers/pglite-ddl';
import { drizzle } from 'drizzle-orm/pglite';
import { PGlite } from '@electric-sql/pglite';

import * as schema from '../db/schema';
import { ResponsesService } from './responses.service';
import type { AppDb } from '../db';
import type { AntiCheatService } from './anti-cheat.service';
import type { QualityAuditService } from './quality-audit.service';
import type { ReputationService } from './reputation.service';
import type { CouponsService } from '../wallet/coupons.service';
import type { WalletService } from '../wallet/wallet.service';
import type { NotificationsService } from '../notifications/notifications.service';
import type { SpinService } from '../spin/spin.service';
import type { CryptoService } from '../common/crypto.service';

const U1 = '11111111-1111-1111-1111-111111111111'; // respondent
const SURVEYOR = '99999999-9999-9999-9999-999999999999';

describe('Tasks category filter (integration)', () => {
  let client: PGlite;
  let db: ReturnType<typeof drizzle<typeof schema>>;
  let service: ResponsesService;

  beforeAll(async () => {
    client = new PGlite();
    await client.exec(FULL_SCHEMA_DDL);
    await client.exec(`
      INSERT INTO users (id, email, role, display_name) VALUES
        ('${U1}',       'r@test.local', 'respondent', 'R'),
        ('${SURVEYOR}', 's@test.local', 'surveyor',   'S');
    `);

    db = drizzle(client, { schema }) as unknown as ReturnType<typeof drizzle<typeof schema>>;
    service = new ResponsesService(
      db as unknown as AppDb,
      {} as AntiCheatService,
      {} as WalletService,
      {} as CouponsService,
      {} as NotificationsService,
      {} as QualityAuditService,
      {} as ReputationService,
      {} as SpinService,
      {} as CryptoService,
    );
  });

  beforeEach(async () => {
    await client.exec(`DELETE FROM survey_responses; DELETE FROM surveys;`);
  });

  async function pub(title: string, category: string | null = null, type: 'standard' | 'mutual' = 'standard') {
    if (category) {
      const r = await client.query<{ id: string }>(
        `INSERT INTO surveys (surveyor_id, title, status, type, category, target_count, completed_count) VALUES ($1, $2, 'published', $3, $4::survey_category, 100, 0) RETURNING id::text`,
        [SURVEYOR, title, type, category],
      );
      return r.rows[0].id;
    }
    const r = await client.query<{ id: string }>(
      `INSERT INTO surveys (surveyor_id, title, status, type, target_count, completed_count) VALUES ($1, $2, 'published', $3, 100, 0) RETURNING id::text`,
      [SURVEYOR, title, type],
    );
    return r.rows[0].id;
  }

  // ─── 測試 ───────────────────────────────────────────────────────────────

  it('1. getAvailableSurveys() 預設不帶 category → 回全部 standard published', async () => {
    await pub('TEST consumer', 'consumer');
    await pub('TEST academic', 'academic');
    await pub('TEST no-cat');

    const list = await service.getAvailableSurveys(U1);
    expect(list.length).toBe(3);
  });

  it('getAvailableSurveys() merchant pilot invitation：accepted 且持有效 pass → 可見；pilot ended → 隱藏', async () => {
    const { vi } = await import('vitest');
    vi.stubEnv('USE_PG_MEM', 'true');
    try {
      const surveyId = await pub('TEST invitation', 'consumer');

      const enterpriseId = (
        await client.query<{ id: string }>(
          `INSERT INTO promotion_enterprises
             (owner_id, name, registration, registration_key, contact, website, status)
           VALUES ($1, $2, $3, $4, $5, $6, 'approved')
           RETURNING id`,
          [
            SURVEYOR,
            'Synthetic Enterprise Co.',
            'SYNTH-REG-0001',
            'synthetic-registration-key-0001',
            'synthetic@example.test',
            'https://synthetic.example.test',
          ],
        )
      ).rows[0].id;

      const pilotId = (
        await client.query<{ id: string }>(
          `INSERT INTO merchant_pilots (enterprise_id, survey_id, state)
           VALUES ($1, $2, 'accepted')
           RETURNING id`,
          [enterpriseId, surveyId],
        )
      ).rows[0].id;

      expect(await service.getAvailableSurveys(U1)).toEqual([]);
      expect((await service.getCategoryCounts(U1)).consumer).toBeUndefined();

      await client.query(
        `INSERT INTO pilot_testers (user_id, alias)
         VALUES ($1, $2)`,
        [U1, 'synthetic-tester'],
      );
      await client.query(
        `INSERT INTO pilot_passes (pilot_id, survey_id, tester_id, claimed_at, expires_at)
         VALUES ($1, $2, $3, now(), now() + interval '1 day')`,
        [pilotId, surveyId, U1],
      );

      const list = await service.getAvailableSurveys(U1);
      expect(list.map((s) => s.id)).toEqual([surveyId]);
      expect((await service.getCategoryCounts(U1)).consumer).toBe(1);

      await client.query(
        `UPDATE merchant_pilots SET state = $1 WHERE id = $2`,
        ['ended', pilotId],
      );

      expect(await service.getAvailableSurveys(U1)).toEqual([]);
      expect((await service.getCategoryCounts(U1)).consumer).toBeUndefined();
    } finally {
      vi.unstubAllEnvs();
    }
  });

  it('2. getAvailableSurveys(category="academic") → 只回 academic', async () => {
    await pub('TEST consumer', 'consumer');
    await pub('TEST academic-1', 'academic');
    await pub('TEST academic-2', 'academic');

    const list = await service.getAvailableSurveys(U1, 'academic');
    expect(list.length).toBe(2);
    expect(list.every((s) => s.title.startsWith('TEST academic'))).toBe(true);
  });

  it('3. getAvailableSurveys mutual 一律排除', async () => {
    await pub('TEST standard', 'consumer', 'standard');
    await pub('TEST mutual',   'consumer', 'mutual');

    const list = await service.getAvailableSurveys(U1);
    expect(list.length).toBe(1);
    expect(list[0].title).toBe('TEST standard');
  });

  it('4. getCategoryCounts: 各分類計數', async () => {
    await pub('TEST consumer-1', 'consumer');
    await pub('TEST consumer-2', 'consumer');
    await pub('TEST academic',   'academic');
    await pub('TEST no-cat'); // 無 category 走 uncategorized
    await pub('TEST mutual',     'wellness', 'mutual'); // mutual 不算

    const counts = await service.getCategoryCounts(U1);
    expect(counts.consumer).toBe(2);
    expect(counts.academic).toBe(1);
    expect(counts.uncategorized).toBe(1);
    expect(counts.wellness).toBeUndefined();
  });

  it('5. getCategoryCounts 排除已填過的', async () => {
    const sa = await pub('TEST academic', 'academic');
    // U1 已填過 sa
    await client.query(
      `INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at) VALUES ($1, $2, 'submitted', NOW())`,
      [sa, U1],
    );

    const counts = await service.getCategoryCounts(U1);
    expect(counts.academic).toBeUndefined();
  });

  it('6. getAvailableSurveys 回傳含 deadlineTier 與 questionCount（任務卡用）', async () => {
    await pub('TEST standard', 'consumer');
    const list = await service.getAvailableSurveys(U1);
    expect(list.length).toBeGreaterThan(0);
    const s = list[0] as Record<string, unknown>;
    expect(s).toHaveProperty('deadlineTier');
    expect(s).toHaveProperty('questionCount');
    expect(typeof s.questionCount).toBe('number');
  });

  it('7. getAvailableSurveys 依獎勵高→低排序（前端 reward 排序所依賴）', async () => {
    await client.query(
      `INSERT INTO surveys (surveyor_id, title, status, type, reward_points, target_count, completed_count)
       VALUES ($1,'低獎','published','standard',10,100,0), ($1,'高獎','published','standard',90,100,0), ($1,'中獎','published','standard',50,100,0)`,
      [SURVEYOR],
    );
    const list = await service.getAvailableSurveys(U1);
    const rewards = list.map((x) => x.rewardPoints);
    const sorted = [...rewards].sort((a, b) => b - a);
    expect(rewards).toEqual(sorted);
    expect(rewards[0]).toBe(90);
  });

  it('8. rewarded 填答不會重新出現在分類或任務列表', async () => {
    const surveyId = await pub('TEST rewarded', 'consumer');
    await client.query(
      `INSERT INTO survey_responses (survey_id, respondent_id, status, submitted_at) VALUES ($1, $2, 'rewarded', NOW())`,
      [surveyId, U1],
    );

    const counts = await service.getCategoryCounts(U1);
    const list = await service.getAvailableSurveys(U1);
    expect(counts.consumer).toBeUndefined();
    expect(list.some((survey) => survey.id === surveyId)).toBe(false);
  });
  it('matches city, district, proximity and reputation together without a profile bypass', async () => {
    const id = await pub('TEST 區域回收', 'academic');
    const criteria = {region:['台北市'],districts:['台北市/信義區'],minReputationScore:65,
      near:{lat:25.034,lng:121.56,radiusKm:1,address:'店面'}};
    const here = {lat:25.034,lng:121.561,accuracy:30,at:Date.now()};
    await client.query('UPDATE surveys SET audience_criteria=$1 WHERE id=$2',[JSON.stringify(criteria),id]);
    expect(await service.getAvailableSurveys(U1,undefined,here)).toHaveLength(0);
    await client.query("INSERT INTO respondent_profiles(user_id,region,district,reputation_score) VALUES($1,'台北市','信義區',60)",[U1]);
    expect(await service.getAvailableSurveys(U1,undefined,here)).toHaveLength(0);
    await client.query("UPDATE respondent_profiles SET reputation_score=65,district='中山區' WHERE user_id=$1",[U1]);
    expect(await service.getAvailableSurveys(U1,undefined,here)).toHaveLength(0);
    await client.query("UPDATE respondent_profiles SET district='信義區' WHERE user_id=$1",[U1]);
    expect(await service.getAvailableSurveys(U1)).toHaveLength(0);
    expect(await service.getAvailableSurveys(U1,undefined,{...here,lat:25.05})).toHaveLength(0);
    expect(await service.getAvailableSurveys(U1,undefined,{...here,at:here.at-1000000})).toHaveLength(0);
    expect(await service.getCategoryCounts(U1,here)).toEqual({academic:1});
    expect(await service.getAvailableSurveys(U1,'academic',here)).toHaveLength(1);
  });
  it('enforces reputation thresholds on member tasks and category totals', async () => {
    await client.query('INSERT INTO respondent_profiles(user_id,reputation_score) VALUES ($1,60) ON CONFLICT(user_id) DO UPDATE SET reputation_score=60',[U1]);
    for (const points of [49,50,100,200]) {
      const id=await pub('Tier '+points,'academic');
      await client.query('UPDATE surveys SET reward_points=$1 WHERE id=$2',[points,id]);
    }
    for (const [score,n] of [[49,1],[50,2],[69,2],[70,3],[90,4],[85,3]]) {
      await client.query('UPDATE respondent_profiles SET reputation_score=$1 WHERE user_id=$2',[score,U1]);
      expect(await service.getAvailableSurveys(U1)).toHaveLength(n);
      expect(await service.getCategoryCounts(U1)).toEqual({academic:n});
    }
  });
});
