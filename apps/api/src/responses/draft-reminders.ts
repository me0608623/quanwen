import { Body, Controller, Get, Inject, Injectable, Logger, NotFoundException, Post, Put, Req, UseGuards } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import type { Request } from 'express';
import { DraftDelivery, ReminderInput, TestDevice, type Settings } from './draft-delivery';
export { ReminderInput } from './draft-delivery';
import { JwtAuthGuard } from '../auth/guards/jwt-auth.guard';
import type { AuthenticatedUser } from '../auth/strategies/jwt.strategy';
import { CryptoService } from '../common/crypto.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb, type DbExecutor } from '../db';
import { listUnfinished } from './unfinished';

const defaults: Settings = { enabled: true, leadMinutes: 120, repeatMinutes: 0 };
const hash = (user: string) => createHash('sha256').update(user).digest('hex');
const deadline = sql`least(f.expires_at,s.auto_close_at,s.expires_at)`;
const prefs = sql`enabled,lead_minutes AS "leadMinutes",repeat_minutes AS "repeatMinutes"`;

export async function clearDraftNotice(tx: DbExecutor, user: string, id: string, keepCutoff = false) {
  await tx.execute(sql`DELETE FROM notifications WHERE user_id=${user}
    AND metadata->>'kind'='draft_expiry' AND metadata->>'surveyId'=${id}
    AND NOT (${keepCutoff} AND (metadata->>'expiresAt')::bigint IS NOT DISTINCT FROM
      (SELECT floor(extract(epoch FROM least(auto_close_at,expires_at))*1000)::bigint FROM surveys WHERE id=${id}))`);
}

const localTime = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

@Injectable()
export class DraftReminders {
  private readonly enabled = process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true';
  private readonly logger = new Logger(DraftReminders.name);
  constructor(@Inject(DB) private readonly db: AppDb, private readonly crypto: CryptoService,
    private readonly delivery?: DraftDelivery) {}

  async read(user: string) {
    if (!this.enabled) throw new NotFoundException();
    const { rows } = await this.db.execute<Settings>(sql`SELECT ${prefs} FROM draft_reminder_settings WHERE user_id=${user}`);
    const settings = rows[0] ?? defaults;
    return this.delivery ? { ...settings, ...await this.delivery.channels(this.db, user) } : settings;
  }

  async save(user: string, settings: Settings, origin?: string) {
    if (!this.enabled) throw new NotFoundException();
    return this.db.transaction(async tx => {
      await tx.execute(sql`INSERT INTO draft_reminder_settings(user_id,owner_hash,enabled,lead_minutes,repeat_minutes)
        VALUES (${user},${hash(user)},${settings.enabled},${settings.leadMinutes},${settings.repeatMinutes})
        ON CONFLICT (user_id) DO UPDATE SET enabled=excluded.enabled,lead_minutes=excluded.lead_minutes,
          repeat_minutes=excluded.repeat_minutes`);
      await this.delivery?.update(tx, user, settings, origin);
      await this.reconcile(tx, user);
      const base = { enabled: settings.enabled, leadMinutes: settings.leadMinutes, repeatMinutes: settings.repeatMinutes };
      return this.delivery ? { ...base, ...await this.delivery.channels(tx, user) } : base;
    });
  }

  // Settings changes and competing workers serialize on this member's settings row.
  // Lock drafts before reading the same eligibility and revision checks as quick resume.
  private async reconcile(tx: DbExecutor, user: string) {
    const { rows: [p] } = await tx.execute<Settings & { in_app: boolean }>(sql`SELECT ${prefs},in_app FROM draft_reminder_settings
      WHERE user_id=${user} FOR UPDATE`);
    const owner = hash(user);
    const due = new Set<string>();
    if (p?.enabled && p.in_app) {
      const { rows } = await tx.execute<{ survey_id: string }>(sql`SELECT survey_id FROM fill_drafts
        WHERE owner_hash=${owner} AND payload IS NOT NULL AND expires_at>now() ORDER BY survey_id FOR UPDATE`);
      const locked = new Set(rows.map(r => r.survey_id));
      const items = locked.size ? await listUnfinished(tx, this.crypto, user, new Map(), []) : [];
      for (const item of items) {
        const remaining = item.expiresAt - Date.now();
        if (!locked.has(item.id) || remaining <= 0 || remaining > p.leadMinutes * 60000) continue;
        due.add(item.id);
        // Sent state survives read, mute/unmute, and retries. A late run sends
        // at most one reminder, never all missed intervals.
        const { rows: claimed } = await tx.execute(sql`UPDATE fill_drafts
          SET reminded_until=${item.expiresAt},reminded_at=clock_timestamp()
          WHERE owner_hash=${owner} AND survey_id=${item.id}
          AND ${item.expiresAt}::bigint > extract(epoch FROM clock_timestamp())*1000
          AND (reminded_until IS DISTINCT FROM ${item.expiresAt} OR
            (${p.repeatMinutes}::int > 0 AND reminded_at <= clock_timestamp() - ${p.repeatMinutes}::int * interval '1 minute'))
          RETURNING survey_id`);
        if (!claimed.length) continue;
        const action = item.closesFirst ? '問卷即將截止' : '草稿即將到期';
        const body = '請在 ' + localTime.format(item.expiresAt) + '（台北時間）前完成填答。';
        const metadata = JSON.stringify({ kind: 'draft_expiry', surveyId: item.id, expiresAt: item.expiresAt });
        // In-app only. The generic system delivery pipeline also sends mail.
        // Refresh one inbox entry instead of stacking unread duplicates.
        await tx.execute(sql`INSERT INTO notifications(user_id,type,title,body,metadata)
          VALUES (${user},'system',${action + ' · ' + Array.from(item.title).slice(0, 170).join('')},${body},${metadata}::jsonb)
          ON CONFLICT (user_id,(metadata->>'surveyId')) WHERE metadata->>'kind'='draft_expiry'
          DO UPDATE SET title=excluded.title,body=excluded.body,metadata=excluded.metadata,is_read=false,created_at=clock_timestamp()`);
      }
    }
    await tx.execute(sql`DELETE FROM notifications WHERE user_id=${user} AND metadata->>'kind'='draft_expiry'
      AND NOT EXISTS (SELECT 1 FROM jsonb_array_elements_text(${JSON.stringify([...due])}::jsonb) AS ids(id)
        WHERE ids.id=metadata->>'surveyId')`);
  }

  @Cron('12 * * * * *', { waitForCompletion: true })
  async tick() {
    if (!this.enabled) return;
    // Include outstanding notices so closures, full quotas and expiry also retire them.
    const { rows } = await this.db.execute<{ user_id: string }>(sql`SELECT p.user_id
      FROM draft_reminder_settings p JOIN fill_drafts f ON p.owner_hash=f.owner_hash
      JOIN surveys s ON s.id=f.survey_id
      WHERE p.enabled AND p.in_app AND f.payload IS NOT NULL AND ${deadline}>now()
        AND ${deadline}<=now()+p.lead_minutes * interval '1 minute'
        AND (f.reminded_until IS DISTINCT FROM floor(extract(epoch FROM ${deadline})*1000)::bigint
          OR (p.repeat_minutes>0 AND f.reminded_at<=now()-p.repeat_minutes * interval '1 minute'))
      UNION SELECT user_id FROM notifications WHERE metadata->>'kind'='draft_expiry'`);
    for (const { user_id } of rows) {
      try {
        await this.db.transaction(tx => this.reconcile(tx, user_id));
      } catch {
        this.logger.warn('草稿提醒暫時無法更新，下個週期重試。');
      }
    }
  }
}

@Controller('tasks/drafts/reminders')
@UseGuards(JwtAuthGuard)
export class DraftReminderController {
  constructor(private readonly reminders: DraftReminders, private readonly delivery: DraftDelivery) {}

  @Post('test-push')
  test(@Req() req: Request, @Body(new ZodValidationPipe(TestDevice)) body: { device: string }) {
    return this.delivery.testPush((req.user as AuthenticatedUser).id, body.device);
  }

  @Get()
  read(@Req() req: Request) {
    return this.reminders.read((req.user as AuthenticatedUser).id);
  }

  @Put()
  save(@Req() req: Request, @Body(new ZodValidationPipe(ReminderInput)) settings: Settings) {
    return this.reminders.save((req.user as AuthenticatedUser).id, settings, req.get('x-quanwen-origin') ?? req.get('origin'));
  }
}
