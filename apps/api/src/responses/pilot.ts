import { WalletService } from '../wallet/wallet.service';
import { SystemConfigService } from '../system-config/system-config.service';
import { publishContract } from '../surveys/publish-contract';
import { and, eq } from 'drizzle-orm';
import {
  BadRequestException,
  Body,
  ConflictException,
  Controller,
  ForbiddenException,
  Get,
  Header,
  Inject,
  NotFoundException,
  Param,
  ParseUUIDPipe,
  Post,
  Req,
  UseGuards,
} from '@nestjs/common';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb } from '../db';
import { notifications, surveyQuestions, surveys } from '../db/schema';
import { publisher, type Publisher } from './enterprises';
import { pilotReport } from './pilot-report';

type Request = { user: Publisher };
const invitation = z.object({ enterpriseId: z.string().uuid() }).strict();
const decision = z.object({ action: z.enum(['accept', 'decline', 'cancel', 'end']) }).strict();
export const selection = z.union([
  z.object({ surveyId: z.string().uuid() }).strict(),
  z
    .object({
      coupon: z.string().trim().min(2).max(80),
      target: z.number().int().min(1).max(100),
      reward: z.number().int().min(0).max(100),
      validity: z.union([z.literal(21), z.literal(35), z.literal(60)]).optional(),
    })
    .strict(),
]);
export const feedback = z
  .object({
    choice: z.enum(['yes', 'maybe', 'no']),
    reason: z.string().trim().max(240),
    followOn: z.string().date().nullable(),
    revision: z.number().int().nonnegative(),
  })
  .strict()
  .refine((v) => v.choice !== 'no' || !v.followOn, '暫不續購時不安排聯絡');
const launch = z
  .object({
    surveyId: z.string().uuid(),
    budget: z.number().int().nonnegative(),
  })
  .strict();
const contact = z.object({ revision: z.number().int().positive() }).strict();

function check(user: Publisher, admin = false) {
  if (process.env.QUANWEN_PREVIEW !== '1' && process.env.USE_PG_MEM !== 'true') throw new NotFoundException();
  if (admin && user.role !== 'admin') throw new ForbiddenException('僅限管理員操作');
  return publisher(user);
}

@Controller('promotions/pilot')
@UseGuards(JwtAuthGuard)
export class PilotController {
  constructor(
    @Inject(DB) private readonly db: AppDb,
    @Inject(WalletService) private readonly wallet: WalletService,
    @Inject(SystemConfigService) private readonly config: SystemConfigService,
  ) {}

  @Get('admin')
  @Header('Cache-Control', 'private, no-store')
  async admin(@Req() { user }: Request) {
    check(user, true);
    return pilotReport(this.db);
  }

  @Get()
  @Header('Cache-Control', 'private, no-store')
  async mine(@Req() { user }: Request) {
    const owner = check(user);
    const [pilot] = await pilotReport(this.db, owner);
    if (!pilot || pilot.state !== 'accepted' || pilot.survey) return { pilot: pilot ?? null, options: [] };
    const { rows } = await this.db.execute(sql`SELECT s.id,s.title,s.status FROM surveys s
      JOIN merchant_pilots p ON p.id=${pilot.id}
      JOIN promotion_enterprises e ON e.id=p.enterprise_id AND e.owner_id=s.surveyor_id AND e.status='approved'
      WHERE s.surveyor_id=${owner} AND s.is_brand_survey AND s.type='standard'
        AND s.external_url IS NULL AND s.reward_mode='fixed'
        AND s.status='draft' AND s.published_at IS NULL
        AND NOT EXISTS (SELECT FROM merchant_pilots other WHERE other.survey_id=s.id)
      ORDER BY s.created_at DESC`);
    return { pilot, options: rows, feeRate: this.config.getPlatformFeeRate() };
  }

  @Post('invite')
  async invite(
    @Req() { user }: Request,
    @Body(new ZodValidationPipe(invitation)) input: z.infer<typeof invitation>,
  ) {
    check(user, true);
    return this.db.transaction(async (tx) => {
      // Serialize admission across all API replicas. Expired seats need no cron job.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('merchant-pilot-seats'))`);
      const {
        rows: [company],
      } = await tx.execute(sql`SELECT id,owner_id FROM promotion_enterprises
        WHERE id=${input.enterpriseId} AND status='approved' FOR SHARE`);
      if (!company || company.owner_id === user.id) throw new ForbiddenException('只能邀請其他已認證的企業');
      await tx.execute(sql`UPDATE merchant_pilots SET state='expired',changed_at=now()
        WHERE state='invited' AND expires_at<=now()`);
      const {
        rows: [seats],
      } = await tx.execute(sql`SELECT count(*)::int AS taken FROM merchant_pilots p
        JOIN promotion_enterprises e ON e.id=p.enterprise_id AND e.status='approved'
        WHERE p.state IN ('invited','accepted')`);
      if (Number(seats.taken) >= 5) throw new ConflictException('本輪 5 家名額已滿，包含待回覆邀請');
      const {
        rows: [row],
      } = await tx.execute(sql`INSERT INTO merchant_pilots(enterprise_id,invited_by)
        VALUES(${company.id},${user.id}) ON CONFLICT DO NOTHING RETURNING id`);
      if (!row) throw new ConflictException('這家店已有邀請或已加入');
      await tx.insert(notifications).values({
        userId: String(company.owner_id),
        type: 'system',
        title: '券問｜店家封閉試營運邀請',
        body: '請在 7 天內前往企業廣告回覆邀請。加入後可建立門市問卷，追蹤填答成本與到店核銷。加入不會自動扣款。',
        metadata: { kind: 'merchant_pilot', pilotId: row.id },
      });
      return { id: row.id };
    });
  }

  @Post(':id/decision')
  async decide(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(decision)) input: z.infer<typeof decision>,
  ) {
    const admin = input.action === 'cancel' || input.action === 'end';
    check(user, admin);
    const next = {
      accept: 'accepted',
      decline: 'declined',
      cancel: 'cancelled',
      end: 'ended',
    }[input.action];
    const { rows } = await this.db.execute(sql`UPDATE merchant_pilots p SET state=${next},changed_at=now(),
      accepted_at=CASE WHEN ${next}='accepted' THEN now() ELSE accepted_at END
      FROM promotion_enterprises e WHERE e.id=p.enterprise_id AND e.status='approved' AND p.id=${id}
      AND ${admin ? sql`e.owner_id<>${user.id}` : sql`e.owner_id=${user.id}`}
      AND ${
        next === 'ended'
          ? sql`p.state='accepted' AND (p.survey_id IS NULL OR EXISTS(
            SELECT FROM surveys s WHERE s.id=p.survey_id AND s.status='closed'))`
          : sql`p.state='invited' AND p.expires_at>now()`
      } RETURNING p.id`);
    if (!rows.length) throw new ConflictException('邀請已失效、無權回覆或問卷尚未結案');
    return { state: next };
  }

  @Post(':id/survey')
  async select(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(selection)) input: z.infer<typeof selection>,
  ) {
    const owner = check(user);
    return this.db.transaction(async (tx) => {
      const {
        rows: [p],
      } = await tx.execute(sql`SELECT p.id,e.name FROM merchant_pilots p
        JOIN promotion_enterprises e ON e.id=p.enterprise_id AND e.status='approved'
        WHERE p.id=${id} AND p.state='accepted' AND e.owner_id=${owner} AND p.survey_id IS NULL
        FOR UPDATE OF p FOR SHARE OF e`);
      if (!p) throw new ConflictException('請先接受邀請，每次試營運限追蹤一份問卷');
      let surveyId: string;
      if ('surveyId' in input) {
        const {
          rows: [allowed],
        } = await tx.execute(sql`SELECT s.id FROM surveys s
          JOIN merchant_pilots p ON p.id=${id}
          WHERE s.id=${input.surveyId} AND s.surveyor_id=${owner} AND s.is_brand_survey
            AND s.type='standard' AND s.external_url IS NULL AND s.reward_mode='fixed'
            AND s.status='draft' AND s.published_at IS NULL
            AND NOT EXISTS(SELECT FROM merchant_pilots other WHERE other.survey_id=s.id)
          FOR UPDATE OF s`);
        if (!allowed) throw new BadRequestException('請選擇自己從未上架的品牌草稿');
        surveyId = input.surveyId;
      } else {
        const [form] = await tx
          .insert(surveys)
          .values({
            surveyorId: owner,
            title: String(p.name) + '｜到店體驗回饋',
            category: 'consumer',
            description: '請分享這次的消費體驗，通過審核後可在優惠券夾查看專屬優惠。',
            status: 'draft',
            isBrandSurvey: true,
            couponTitle: input.coupon,
            aiReviewEnabled: false,
            couponExpiresAt: new Date(Date.now() + (input.validity ?? 35) * 86400000),
            targetCount: input.target,
            baseRewardPoints: input.reward,
            rewardPoints: input.reward,
          })
          .returning({ id: surveys.id });
        surveyId = form.id;
        await tx.insert(surveyQuestions).values(
          [
            '你對這次到店體驗的整體評價如何？',
            '你對商品品質滿意嗎？',
            '你對門市服務滿意嗎？',
            '你願意再次光顧嗎？',
            '最希望我們改善什麼？請勿填寫個人資料。',
          ].map((title, i) => ({
            surveyId,
            title,
            sortOrder: i,
            type: i === 4 ? ('text' as const) : ('rating' as const),
            isRequired: i !== 4,
          })),
        );
      }
      await tx.execute(sql`UPDATE merchant_pilots SET survey_id=${surveyId},changed_at=now(),
        template_version=CASE WHEN ${'surveyId' in input} THEN NULL ELSE (SELECT updated_at FROM surveys WHERE id=${surveyId}) END WHERE id=${id}`);
      return { surveyId };
    });
  }

  // Fast path only for an unchanged five-question template. An old confirmation
  // cannot launch an unlinked, edited, scheduled or differently priced draft.
  @Post(':id/launch')
  async launch(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(launch)) input: z.infer<typeof launch>,
  ) {
    const owner = check(user);
    return this.db.transaction(async (tx) => {
      const {
        rows: [link],
      } =
        await tx.execute(sql`SELECT p.id FROM merchant_pilots p JOIN promotion_enterprises e ON e.id=p.enterprise_id
        WHERE p.id=${id} AND p.state='accepted' AND p.survey_id=${input.surveyId} AND p.template_version IS NOT NULL
          AND e.owner_id=${owner} AND e.status='approved' FOR UPDATE OF p FOR SHARE OF e`);
      if (!link) throw new ConflictException('請更新試營運資料');
      const [form] = await tx
        .select()
        .from(surveys)
        .where(
          and(
            eq(surveys.id, input.surveyId),
            eq(surveys.surveyorId, owner),
            eq(surveys.status, 'draft'),
            sql`updated_at=(SELECT template_version FROM merchant_pilots WHERE id=${id})`,
            sql`(SELECT count(*) FROM survey_questions WHERE survey_id=${input.surveyId})=5`,
          ),
        )
        .for('update');
      if (
        !form ||
        !form.isBrandSurvey ||
        form.aiReviewEnabled ||
        form.scheduledPublishAt ||
        form.deadlineTier !== 'standard' ||
        form.publishedAt ||
        form.lotteryCoinAmount ||
        form.rewardMode !== 'fixed'
      )
        throw new ConflictException('草稿已變更，請到編輯器確認發布');
      const cost =
        (form.rewardPoints + Math.ceil(form.rewardPoints * this.config.getPlatformFeeRate())) *
        form.targetCount;
      if (cost !== input.budget) throw new ConflictException('預算已變更，請更新後重新確認');
      await publishContract(tx, form, this.wallet);
      return { surveyId: form.id };
    });
  }

  @Post(':id/unlink')
  async unlink(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(z.object({ surveyId: z.string().uuid() }).strict()))
    input: { surveyId: string },
  ) {
    const owner = check(user);
    return this.db.transaction(async (tx) => {
      const { rows } = await tx.execute(sql`SELECT p.id FROM merchant_pilots p
        JOIN promotion_enterprises e ON e.id=p.enterprise_id AND e.status='approved'
        JOIN surveys s ON s.id=p.survey_id AND s.surveyor_id=e.owner_id
        WHERE p.id=${id} AND e.owner_id=${owner} AND p.state='accepted' AND s.id=${input.surveyId}
          AND (s.published_at IS NULL OR NOT s.is_brand_survey)
          AND NOT EXISTS(SELECT FROM merchant_campaigns m WHERE m.survey_id=s.id AND m.enterprise_id=e.id)
        FOR UPDATE OF p,s`);
      if (!rows.length) throw new ConflictException('已上架的品牌問卷無法解除追蹤');
      await tx.execute(
        sql`UPDATE merchant_pilots SET survey_id=NULL,template_version=NULL,changed_at=now() WHERE id=${id}`,
      );
      return { unlinked: true };
    });
  }

  @Post(':id/intent')
  async intent(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(feedback)) input: z.infer<typeof feedback>,
  ) {
    const owner = check(user);
    return this.db.transaction(async (tx) => {
      const {
        rows: [pilot],
      } = await tx.execute(sql`SELECT p.id FROM merchant_pilots p
        JOIN promotion_enterprises e ON e.id=p.enterprise_id AND e.status='approved'
        JOIN merchant_campaigns m ON m.survey_id=p.survey_id AND m.enterprise_id=e.id
        WHERE p.id=${id} AND p.state='accepted' AND e.owner_id=${owner} FOR UPDATE OF p FOR SHARE OF e`);
      if (!pilot) throw new ForbiddenException('僅限已上架的受邀店家提交意願');
      const {
        rows: [saved],
      } = await tx.execute(sql`INSERT INTO pilot_intents(pilot_id,revision,choice,reason,follow_on)
        SELECT ${id}::uuid,${input.revision + 1}::int,${input.choice},${input.reason},${input.followOn}::date
        WHERE ${input.revision}::int=(SELECT coalesce(max(revision),0) FROM pilot_intents WHERE pilot_id=${id})
          AND coalesce(${input.followOn}::date >= (now() AT TIME ZONE 'Asia/Taipei')::date,true)
        RETURNING revision`);
      if (!saved) throw new ConflictException('請檢查聯絡日期，或重新整理以取得最新回覆');
      return saved;
    });
  }

  @Post(':id/contact')
  async contact(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(contact)) input: z.infer<typeof contact>,
  ) {
    check(user, true);
    return this.db.transaction(async (tx) => {
      // Serialize with edits, then read the latest answer in a fresh statement.
      await tx.execute(sql`SELECT id FROM merchant_pilots WHERE id=${id} FOR UPDATE`);
      const { rows } =
        await tx.execute(sql`UPDATE pilot_intents i SET contacted_at=now(),contacted_by=${user.id}
      FROM merchant_pilots p JOIN promotion_enterprises e ON e.id=p.enterprise_id
      WHERE p.id=${id} AND i.pilot_id=p.id AND e.owner_id<>${user.id} AND e.status='approved'
        AND p.state='accepted' AND i.follow_on<=(now() AT TIME ZONE 'Asia/Taipei')::date AND i.contacted_at IS NULL
        AND i.revision=${input.revision} AND NOT EXISTS (
          SELECT FROM pilot_intents newer WHERE newer.pilot_id=i.pilot_id AND newer.revision>i.revision)
      RETURNING i.id`);
      if (!rows.length) throw new ConflictException('沒有可登記的聯絡，或意願已更新');
      return { recorded: true };
    });
  }
}
