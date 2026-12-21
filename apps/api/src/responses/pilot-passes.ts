import {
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
import { Throttle } from '@nestjs/throttler';
import { createHash, randomBytes } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb } from '../db';
import { publisher, type Publisher } from './enterprises';
import { pilotEnabled } from './pilot-access';

type Request = { user: Publisher };
const issue = z
  .object({
    alias: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-F0-9]{12}$/),
  })
  .strict();
const redeem = z
  .object({
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-F0-9]{20}$/),
  })
  .strict();
const cancel = z.object({ passId: z.string().uuid() }).strict();
const hash = (code: string) => createHash('sha256').update(code).digest('hex');
function check(user: Publisher, tester = false) {
  if (!pilotEnabled()) throw new NotFoundException();
  if (!tester) return publisher(user);
  if (user.role !== 'respondent') throw new ForbiddenException('請使用填答帳號');
  return user.id;
}

const openForm = sql`p.state='accepted' AND e.status='approved' AND s.status='published'
 AND s.completed_count < s.target_count AND (s.expires_at IS NULL OR s.expires_at>now())
 AND (s.auto_close_at IS NULL OR s.auto_close_at>now())
 AND (s.auto_close_after_n IS NULL OR s.completed_count<s.auto_close_after_n)
 AND s.coupon_expires_at>now()`;

@Controller('promotions/pilot-passes')
@UseGuards(JwtAuthGuard)
@Throttle({ medium: { ttl: 60000, limit: 30 } })
export class PilotPasses {
  constructor(@Inject(DB) private readonly db: AppDb) {}

  @Post('identity')
  @Header('Cache-Control', 'private, no-store')
  async identity(@Req() { user }: Request) {
    const tester = check(user, true);
    const {
      rows: [row],
    } = await this.db.execute(sql`INSERT INTO pilot_testers(user_id,alias)
      VALUES(${tester},${randomBytes(6).toString('hex').toUpperCase()})
      ON CONFLICT(user_id) DO UPDATE SET user_id=EXCLUDED.user_id RETURNING alias`);
    return { alias: String(row.alias) };
  }

  @Get(':id')
  @Header('Cache-Control', 'private, no-store')
  async list(@Req() { user }: Request, @Param('id', ParseUUIDPipe) id: string) {
    const owner = check(user);
    return (
      await this.db.execute(sql`SELECT x.id,t.alias,x.expires_at AS "expiresAt",
        CASE WHEN x.claimed_at IS NOT NULL THEN 'claimed' WHEN x.expires_at<=now() THEN 'expired' ELSE 'waiting' END AS state
      FROM pilot_passes x JOIN pilot_testers t ON t.user_id=x.tester_id
      JOIN merchant_pilots p ON p.id=x.pilot_id AND p.survey_id=x.survey_id
      JOIN promotion_enterprises e ON e.id=p.enterprise_id
      WHERE p.id=${id} AND e.owner_id=${owner} AND p.state='accepted' AND e.status='approved'
      ORDER BY x.expires_at DESC,x.id`)
    ).rows;
  }

  @Post(':id/issue')
  @Header('Cache-Control', 'private, no-store')
  async issue(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(issue)) input: z.infer<typeof issue>,
  ) {
    const owner = check(user);
    const code = randomBytes(10).toString('hex').toUpperCase();
    const {
      rows: [row],
    } = await this.db.execute(sql`INSERT INTO pilot_passes(pilot_id,survey_id,tester_id,digest,expires_at)
      SELECT p.id,s.id,t.user_id,${hash(code)},least(now()+interval '7 days',s.expires_at,s.auto_close_at,s.coupon_expires_at)
      FROM merchant_pilots p JOIN promotion_enterprises e ON e.id=p.enterprise_id JOIN surveys s ON s.id=p.survey_id
      JOIN pilot_testers t ON t.alias=${input.alias} JOIN users u ON u.id=t.user_id
      WHERE p.id=${id} AND e.owner_id=${owner} AND u.status='active' AND u.deleted_at IS NULL AND u.role='respondent' AND ${openForm}
      ON CONFLICT(survey_id,tester_id) DO UPDATE SET digest=EXCLUDED.digest,expires_at=EXCLUDED.expires_at,id=EXCLUDED.id
      WHERE pilot_passes.claimed_at IS NULL AND pilot_passes.expires_at<=now()
      RETURNING id,expires_at AS "expiresAt"`);
    if (!row) throw new ConflictException('請確認試填代號、問卷收件狀態及是否已邀請。補發前請先取消舊碼。');
    return { id: String(row.id), expiresAt: row.expiresAt, code };
  }

  @Post(':id/cancel')
  async cancel(
    @Req() { user }: Request,
    @Param('id', ParseUUIDPipe) id: string,
    @Body(new ZodValidationPipe(cancel)) input: z.infer<typeof cancel>,
  ) {
    const owner = check(user);
    const { rows } = await this.db
      .execute(sql`DELETE FROM pilot_passes x USING merchant_pilots p,promotion_enterprises e
      WHERE x.id=${input.passId} AND x.pilot_id=p.id AND p.id=${id} AND e.id=p.enterprise_id AND e.status='approved'
      AND p.state='accepted' AND e.owner_id=${owner} AND x.claimed_at IS NULL RETURNING x.id`);
    if (!rows.length) throw new ConflictException('邀請已使用或無法取消');
    return { cancelled: true };
  }

  @Post('claim')
  @Header('Cache-Control', 'private, no-store')
  async claim(@Req() { user }: Request, @Body(new ZodValidationPipe(redeem)) input: z.infer<typeof redeem>) {
    const tester = check(user, true);
    const {
      rows: [result],
    } = await this.db.execute(sql`UPDATE pilot_passes x SET claimed_at=clock_timestamp(),digest=NULL
      FROM merchant_pilots p JOIN promotion_enterprises e ON e.id=p.enterprise_id JOIN surveys s ON s.id=p.survey_id
      WHERE x.survey_id=s.id AND x.pilot_id=p.id AND ${openForm}
        AND x.tester_id=${tester} AND x.digest=${hash(input.code)} AND x.claimed_at IS NULL AND x.expires_at>clock_timestamp()
      RETURNING x.survey_id AS "surveyId"`);
    if (!result) throw new ConflictException('邀請碼不適用此帳號、已失效或問卷已停止收件。');
    return { surveyId: String(result.surveyId) };
  }
}
