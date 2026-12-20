import { BadRequestException, Body, Controller, ForbiddenException, Get, Headers, Inject, Injectable, Logger, NotFoundException, Post, Put } from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, ECDH } from 'node:crypto';
import { sql } from 'drizzle-orm';
import * as webpush from 'web-push';
import { z } from 'zod';
import { CryptoService } from '../common/crypto.service';
import { ZodValidationPipe } from '../common/pipes/zod-validation.pipe';
import { DB, type AppDb, type DbExecutor } from '../db';
import { canSendReminder, sendReminderMail } from './reminder-mail';
import { listUnfinished } from './unfinished';

const hash = (s: string) => createHash('sha256').update(s).digest('hex');
// Persist only known protocol errors. Provider text can include the private
// endpoint or an authorization value, so never store or log arbitrary bodies.
export function pushFailure(error: unknown) {
  const err = error as { statusCode?: number; code?: string; body?: string } | null;
  const status = Number(err?.statusCode);
  let reason: unknown;
  try { reason = JSON.parse(err?.body || '{}').reason; } catch { /* Some responses are plain text. */ }
  const allowed = ['BadTtl', 'BadUrgency', 'BadWebPushRequest', 'BadWebPushTopic', 'VapidPkHashMismatch',
    'BadAuthorizationHeader', 'BadJwtToken', 'BadVapidPublicKey', 'IdleTimeout', 'BadDeviceToken',
    'Unregistered', 'TooManyRequests', 'ServiceUnavailable', 'Forbidden', 'BadPath'];
  const network = ['ECONNRESET', 'ETIMEDOUT', 'ECONNREFUSED', 'ENOTFOUND', 'EAI_AGAIN', 'ENETUNREACH'];
  return {
    status: Number.isInteger(status) && status >= 100 && status <= 599 ? status : 0,
    reason: typeof reason === 'string' && allowed.includes(reason) ? reason :
      err?.code && network.includes(err.code) ? err.code : status ? 'ProviderError' : 'Unconfirmed',
  };
}
const lead = [15, 30, 60, 120, 360, 720];
const repeat = [0, 15, 30, 60, 120];
const subscription = z.object({
  endpoint: z.string().max(2048).url().refine(value => {
    try {
      const u = new URL(value);
      return u.protocol === 'https:' && !u.port && !u.username && !u.password && !u.hash &&
        u.pathname.length > 1 && (['fcm.googleapis.com', 'updates.push.services.mozilla.com',
          'web.push.apple.com'].includes(u.hostname) || u.hostname.endsWith('.notify.windows.com'));
    } catch { return false; }
  }),
  keys: z.object({
    auth: z.string().regex(/^[\w-]{22}$/),
    p256dh: z.string().regex(/^[\w-]{87}$/).refine(k => {
      try {
        const raw = Buffer.from(k, 'base64url');
        return raw.length === 65 && raw[0] === 4 && !!ECDH.convertKey(raw, 'prime256v1');
      } catch { return false; }
    }),
  }).strict(),
}).strict();

export const ReminderInput = z.object({
  enabled: z.boolean(),
  leadMinutes: z.number().int().refine(n => lead.includes(n)),
  repeatMinutes: z.number().int().refine(n => repeat.includes(n)),
  channels: z.object({ inApp: z.boolean(), email: z.boolean(), push: z.boolean() }).strict().optional(),
  subscription: subscription.optional(),
}).strict().refine(p => p.repeatMinutes < p.leadMinutes && (!p.subscription || p.channels?.push) &&
  (!p.enabled || !p.channels || Object.values(p.channels).some(Boolean)));
export type Settings = z.infer<typeof ReminderInput>;
export const TestDevice = z.object({ device: z.string().regex(/^[a-f0-9]{64}$/) }).strict();
const TestReceipt = z.object({ id: z.string().uuid() }).strict();
type Channel = 'email' | 'push';
type Method = { channel: Channel; target: string };
type Owner = { user_id: string | null; owner_hash: string };
type Profile = { email: string; email_verified: boolean; email_opt_out: boolean; active: boolean };
type Device = { sealed: string; endpoint_hash: string; enabled: boolean; lead_minutes: number; repeat_minutes: number };
type Sealed = { subscription: webpush.PushSubscription; guest?: string };
type Item = Awaited<ReturnType<typeof listUnfinished>>[number];
type Destination = Method & { mail?: string; origin?: string; device?: webpush.PushSubscription };
type Attempt = Destination & { id: string; retry: boolean };
const isPreview = () => process.env.QUANWEN_PREVIEW === '1' || process.env.USE_PG_MEM === 'true';

function validOrigin(origin?: string) {
  if (!origin) return false;
  return /^https:\/\/quanwen-[a-z0-9-]+-409500476s-projects\.vercel\.app$/.test(origin) ||
    (process.env.USE_PG_MEM === 'true' && /^http:\/\/(localhost|127\.0\.0\.\d+):\d+$/.test(origin));
}
function emailStatus(user?: Profile) {
  if (!user?.active || !user.email_verified || !z.string().email().safeParse(user.email).success ||
      (process.env.QUANWEN_PREVIEW === '1' && /^user\d*@quanwen\.com$/i.test(user.email)) ||
      user.email.endsWith('.placeholder') || user.email.endsWith('@guest.quanwen.local')) return 'unverified';
  if (user.email_opt_out) return 'optedOut';
  if (!canSendReminder(user.email)) return 'unconfigured';
  return 'ready';
}
async function profile(db: DbExecutor, user: string) {
  return (await db.execute<Profile>(sql`SELECT email,email_verified,email_opt_out,
    (deleted_at IS NULL AND status='active') AS active FROM users WHERE id=${user}`)).rows[0];
}
const date = new Intl.DateTimeFormat('zh-TW', {
  timeZone: 'Asia/Taipei', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hour12: false,
});

@Injectable()
export class DraftDelivery {
  private readonly logger = new Logger(DraftDelivery.name);
  constructor(@Inject(DB) private readonly db: AppDb, private readonly crypto: CryptoService) {}

  // Reuse the same application server key after restarts and concurrent first visits.
  private async keys() {
    const read = async () => (await this.db.execute<{ public_key: string; sealed_private: string }>(
      sql`SELECT public_key,sealed_private FROM draft_push_vapid WHERE singleton`)).rows[0];
    let row = await read();
    if (!row) {
      const keys = webpush.generateVAPIDKeys();
      await this.db.execute(sql`INSERT INTO draft_push_vapid VALUES
        (true,${keys.publicKey},${this.crypto.encrypt(keys.privateKey)}) ON CONFLICT DO NOTHING`);
      row = await read();
    }
    return row;
  }

  async publicKey() {
    if (!isPreview()) throw new NotFoundException();
    return { publicKey: (await this.keys()).public_key };
  }

  async channels(db: DbExecutor, subject: string) {
    const owner = hash(subject);
    const { rows: [row] } = await db.execute<{ in_app: boolean; email: boolean; email_target: string; endpoint_hash: string | null }>(sql`
      SELECT p.in_app,p.email,p.email_target,d.endpoint_hash FROM (SELECT ${owner}::text AS owner_hash) a
      LEFT JOIN draft_reminder_settings p USING(owner_hash) LEFT JOIN draft_push_devices d USING(owner_hash)`);
    const account = subject.startsWith('public:') ? undefined : await profile(db, subject);
    const status = emailStatus(account);
    const test = row.endpoint_hash && await this.testStatus(db, owner, row.endpoint_hash);
    return { ...(test && { test }), channels: { inApp: row.in_app ?? true, email: status === 'ready' && !!account &&
      row.email === true && row.email_target === hash(account.email), push: !!row.endpoint_hash },
      device: row.endpoint_hash, emailStatus: status };
  }

  async update(tx: DbExecutor, subject: string, input: Settings, origin?: string) {
    const channels = input.channels;
    if (!channels) return; // Older clients only change timing.
    const guest = subject.startsWith('public:');
    const owner = hash(subject);
    if (guest && channels.email) throw new ForbiddenException();
    if (!guest) {
      const account = await profile(tx, subject);
      if (channels.email && (emailStatus(account) !== 'ready' || !validOrigin(origin))) {
        throw new BadRequestException('電子郵件尚未啟用，請確認信箱驗證及寄件設定。');
      }
      await tx.execute(sql`UPDATE draft_reminder_settings SET in_app=${channels.inApp},email=${channels.email},
        email_target=${channels.email ? hash(account.email) : null},web_origin=${channels.email ? origin : null}
        WHERE user_id=${subject}`);
    }
    if (!channels.push) {
      await tx.execute(sql`DELETE FROM draft_push_devices WHERE owner_hash=${owner}`);
      return;
    }
    if (input.subscription) {
      const endpoint = hash(input.subscription.endpoint);
      const sealed = this.crypto.encrypt(JSON.stringify({ subscription: input.subscription, guest: guest ? subject : undefined }));
      // One explicitly selected device per account, one owner per endpoint.
      await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('draft-device'),hashtext(${endpoint}))`);
      await tx.execute(sql`DELETE FROM draft_push_devices WHERE endpoint_hash=${endpoint} AND owner_hash<>${owner}`);
      await tx.execute(sql`INSERT INTO draft_push_devices(owner_hash,user_id,endpoint_hash,sealed,enabled,lead_minutes,repeat_minutes)
        VALUES(${owner},${guest ? null : subject},${endpoint},${sealed},${input.enabled},${input.leadMinutes},${input.repeatMinutes})
        ON CONFLICT(owner_hash) DO UPDATE SET endpoint_hash=excluded.endpoint_hash,sealed=excluded.sealed,
          enabled=excluded.enabled,lead_minutes=excluded.lead_minutes,repeat_minutes=excluded.repeat_minutes,updated_at=now()`);
    } else {
      const result = await tx.execute(sql`UPDATE draft_push_devices SET enabled=${input.enabled},
        lead_minutes=${input.leadMinutes},repeat_minutes=${input.repeatMinutes},updated_at=now()
        WHERE owner_hash=${owner} RETURNING owner_hash`);
      if (!result.rows.length) throw new BadRequestException('推播訂閱已失效，請重新啟用。');
    }
  }

  async guest(token: string, input?: Settings) {
    if (!isPreview()) throw new NotFoundException();
    if (!z.string().uuid().safeParse(token).success) throw new ForbiddenException();
    const subject = 'public:' + token;
    if (input) await this.db.transaction(tx => this.update(tx, subject, input));
    const { device, test } = await this.channels(this.db, subject);
    return { device, ...(test && { test }) };
  }

  private async push(device: webpush.PushSubscription, tag: string, body: string, expires: number, receipt: { testId: string } | { deliveryId: string }) {
    const keys = await this.keys();
    const ttl = Math.min(3600, Math.floor((expires - Date.now()) / 1000));
    if (ttl <= 0) return 0;
    const result = await webpush.sendNotification(device, JSON.stringify({ body, tag, expires, ...receipt }), {
      // Use a fixed-length base64url-compatible topic for the provider,
      // keeping the service worker's human-readable test tag separate.
      topic: 'testId' in receipt ? hash(tag).slice(0, 32) : tag, TTL: ttl, timeout: 15000,
      urgency: 'testId' in receipt ? 'high' : 'normal', vapidDetails: {
        subject: 'https://quanwen-api-survey-preview.onrender.com',
        publicKey: keys.public_key, privateKey: this.crypto.decrypt(keys.sealed_private),
      },
    });
    return result.statusCode;
  }

  private async testStatus(db: DbExecutor, owner: string, target: string) {
    const { rows: [row] } = await db.execute<{ accepted: boolean | null; displayed: boolean; requested_at: Date | string }>(
      sql`SELECT accepted,displayed_at IS NOT NULL AS displayed,requested_at FROM draft_push_tests
        WHERE owner_hash=${owner} AND endpoint_hash=${target} AND requested_at>now()-interval '5 minutes'`);
    if (row) return { accepted: row.accepted, displayed: row.displayed, requestedAt: new Date(row.requested_at).getTime() };
  }

  // The current device must already be enrolled. A saved endpoint, not an
  // arbitrary URL or client-provided payload, is the only possible target.
  async testPush(subject: string, target: string) {
    if (!isPreview()) throw new NotFoundException();
    const owner = hash(subject);
    const job = await this.db.transaction(async tx => {
      const { rows: [d] } = await tx.execute<Device>(sql`SELECT * FROM draft_push_devices d
        WHERE owner_hash=${owner} AND endpoint_hash=${target} AND enabled AND (user_id IS NULL OR EXISTS (
          SELECT 1 FROM draft_reminder_settings p JOIN users u ON u.id=p.user_id
          WHERE p.owner_hash=d.owner_hash AND p.enabled AND u.status='active' AND u.deleted_at IS NULL)) FOR UPDATE`);
      if (!d) throw new ForbiddenException();
      const { rows: [test] } = await tx.execute<{ id: string }>(sql`INSERT INTO draft_push_tests AS t(endpoint_hash,owner_hash)
        VALUES (${target},${owner}) ON CONFLICT(endpoint_hash) DO UPDATE SET owner_hash=excluded.owner_hash,
          requested_at=now(),accepted=NULL,displayed_at=NULL,provider_status=NULL,failure_reason=NULL,id=gen_random_uuid()
        WHERE t.requested_at<=now()-interval '5 minutes' RETURNING id`);
      if (!test) return;
      const { subscription }: Sealed = JSON.parse(this.crypto.decrypt(d.sealed));
      return { id: test.id, subscription };
    });
    if (job) {
      const { status, reason } = await this.push(job.subscription, 'qw-draft-test', '已收到券問的測試推播。', Date.now() + 120000, { testId: job.id })
        .then(status => ({ status, reason: null })).catch(pushFailure);
      await this.db.execute(sql`UPDATE draft_push_tests SET accepted=${status >= 200 && status < 300},
        provider_status=${status},failure_reason=${reason} WHERE id=${job.id}`);
      if (status === 404 || status === 410) {
        await this.db.execute(sql`DELETE FROM draft_push_devices WHERE owner_hash=${owner} AND endpoint_hash=${target}`);
      }
    }
    return { sent: !!job, test: await this.testStatus(this.db, owner, target) };
  }

  // Only the encrypted push contains this random receipt. It is never
  // returned by the settings API and cannot create a notification.
  async displayed(id: string) {
    if (!isPreview()) throw new NotFoundException();
    await this.db.execute(sql`UPDATE draft_push_tests SET displayed_at=now()
      WHERE id=${id} AND displayed_at IS NULL AND requested_at>now()-interval '5 minutes'`);
    // An old or duplicate acknowledgement must not claim the next repeat.
    await this.db.execute(sql`UPDATE draft_delivery_receipts SET displayed_at=now()
      WHERE channel='push' AND event_id=${id} AND displayed_at IS NULL AND deadline>extract(epoch FROM now())*1000`);
  }

  // Issue one durable attempt per owner, form, effective deadline and channel.
  // Retries only follow a provider refusal or an idempotent email request.
  private async claim(tx: DbExecutor, owner: string, item: Item, method: Destination, minutes: number) {
    const { rows: [row] } = await tx.execute<{ event_id: string; attempts: number }>(sql`
      INSERT INTO draft_delivery_receipts AS r(owner_hash,survey_id,channel,deadline,target_hash)
      VALUES(${owner},${item.id},${method.channel},${item.expiresAt},${method.target})
      ON CONFLICT(owner_hash,survey_id,channel,deadline) DO UPDATE SET
        event_id=CASE WHEN r.state='retry' THEN r.event_id ELSE gen_random_uuid() END,
        attempts=CASE WHEN r.state='retry' THEN r.attempts+1 ELSE 1 END,
        attempted_at=now(),state='sending',retry_at=NULL,target_hash=excluded.target_hash,displayed_at=NULL
      WHERE (r.state='retry' AND r.displayed_at IS NULL AND r.retry_at<=now() AND r.target_hash=excluded.target_hash)
        OR (r.state IN ('accepted','failed') AND ${minutes}::int>0
          AND r.attempted_at<=now()-${minutes}::int * interval '1 minute')
      RETURNING event_id,attempts`);
    return row && { ...method, id: row.event_id, retry: row.attempts < 3 };
  }

  private async deliver(owner: string, item: Item, attempt: Attempt) {
    const body = '有一份尚未送出的問卷，請於 ' + date.format(item.expiresAt) + '（台北時間）前完成。';
    let status = 0;
    try {
      if (attempt.channel === 'email') {
        status = await sendReminderMail(attempt.mail!, attempt.id, '券問｜未完成問卷提醒',
          body + '\n查看草稿或調整提醒設定\n' + attempt.origin + '/unfinished');
      } else {
        status = await this.push(attempt.device!, hash(owner + ':' + item.id).slice(0, 32), body, item.expiresAt, { deliveryId: attempt.id });
      }
    } catch (error) {
      status = Number((error as { statusCode?: number })?.statusCode ?? 0);
    }
    if (attempt.channel === 'push' && [404, 410].includes(status)) {
      await this.db.execute(sql`DELETE FROM draft_push_devices WHERE owner_hash=${owner} AND endpoint_hash=${attempt.target}`);
    }
    const accepted = status >= 200 && status < 300;
    const retry = attempt.retry && (status === 429 || status >= 500 || (!status && attempt.channel === 'email'));
    await this.db.execute(sql`UPDATE draft_delivery_receipts SET state=${accepted ? 'accepted' : retry ? 'retry' : 'failed'},
      retry_at=CASE WHEN ${retry} THEN now()+interval '1 minute' END WHERE owner_hash=${owner}
        AND survey_id=${item.id} AND channel=${attempt.channel} AND deadline=${item.expiresAt} AND event_id=${attempt.id}`);
  }

  // Only claim the next send. A user can opt out, change devices or submit
  // during a slow request. Recheck consent and eligibility after each call.
  private async claimNext(tx: DbExecutor, { user_id: user, owner_hash: owner }: Owner, checked: Set<string>) {
    const { rows: [p] } = await tx.execute<{ enabled: boolean; email: boolean; email_target: string; web_origin: string;
      lead_minutes: number; repeat_minutes: number }>(sql`SELECT * FROM draft_reminder_settings WHERE owner_hash=${owner} FOR UPDATE`);
    const { rows: [d] } = await tx.execute<Device>(sql`SELECT * FROM draft_push_devices WHERE owner_hash=${owner} FOR UPDATE`);
    if (user ? !p?.enabled : !d?.enabled) return;
    const account = user ? await profile(tx, user) : null;
    if (user && !account?.active) return;
    const sealed: Sealed | null = d && (user || d.enabled) ? JSON.parse(this.crypto.decrypt(d.sealed)) : null;
    const subject = user ?? sealed?.guest;
    if (!subject || hash(subject) !== owner) return;
    const methods: Destination[] = [];
    if (account && p.email && emailStatus(account) === 'ready' && hash(account.email) === p.email_target && validOrigin(p.web_origin)) {
      methods.push({ channel: 'email', mail: account.email, origin: p.web_origin, target: p.email_target });
    }
    if (sealed) methods.push({ channel: 'push', device: sealed.subscription, target: d.endpoint_hash });
    if (!methods.length) return;
    const prefs = user ? p : d;
    const { rows } = await tx.execute<{ survey_id: string }>(sql`SELECT survey_id FROM fill_drafts
      WHERE owner_hash=${owner} AND payload IS NOT NULL AND expires_at>now() ORDER BY survey_id FOR UPDATE`);
    const ids = new Set(rows.map(r => r.survey_id));
    const items = await listUnfinished(tx, this.crypto, subject, new Map(), []);
    for (const item of items) {
      const remaining = item.expiresAt - Date.now();
      if (!ids.has(item.id) || remaining <= 0 || remaining > prefs.lead_minutes * 60000) continue;
      for (const method of methods) {
        const key = item.id + ':' + method.channel;
        if (checked.has(key)) continue;
        checked.add(key);
        const attempt = await this.claim(tx, owner, item, method, prefs.repeat_minutes);
        if (attempt) return { item, attempt };
      }
    }
  }

  private async dispatch(owner: Owner) {
    const checked = new Set<string>();
    // Keep network requests outside the transaction. Bound work per owner per tick.
    for (let i = 0; i < 10; i++) {
      const job = await this.db.transaction(tx => this.claimNext(tx, owner, checked));
      if (!job) return;
      await this.deliver(owner.owner_hash, job.item, job.attempt);
    }
  }

  @Cron('30 * * * * *', { waitForCompletion: true })
  async tick() {
    if (!isPreview()) return;
    await this.db.execute(sql`DELETE FROM draft_push_tests WHERE requested_at<=now()-interval '5 minutes'`);
    await this.db.execute(sql`DELETE FROM draft_push_devices d WHERE d.user_id IS NULL
      AND d.updated_at < now()-interval '90 days'
      AND NOT EXISTS(SELECT 1 FROM fill_drafts f WHERE f.owner_hash=d.owner_hash AND f.expires_at>now())`);
    await this.db.execute(sql`DELETE FROM draft_delivery_receipts WHERE deadline<=extract(epoch FROM now())*1000`);
    await this.db.execute(sql`UPDATE draft_delivery_receipts SET
      state=CASE WHEN channel='email' AND attempts<3 THEN 'retry' ELSE 'failed' END,retry_at=now()
      WHERE state='sending' AND attempted_at<now()-interval '5 minutes'`);
    const { rows } = await this.db.execute<Owner>(sql`SELECT DISTINCT a.user_id,a.owner_hash FROM (
        SELECT p.user_id,p.owner_hash,p.lead_minutes FROM draft_reminder_settings p
          WHERE p.enabled AND (p.email OR EXISTS(SELECT 1 FROM draft_push_devices d WHERE d.owner_hash=p.owner_hash))
        UNION ALL SELECT user_id,owner_hash,lead_minutes FROM draft_push_devices WHERE user_id IS NULL AND enabled
      ) a JOIN fill_drafts f ON a.owner_hash=f.owner_hash JOIN surveys s ON s.id=f.survey_id
      WHERE f.payload IS NOT NULL AND least(f.expires_at,s.auto_close_at,s.expires_at)>now()
        AND least(f.expires_at,s.auto_close_at,s.expires_at)<=now()+a.lead_minutes * interval '1 minute'`);
    for (const row of rows) {
      try { await this.dispatch(row); } catch { this.logger.warn('暫時無法處理草稿外部提醒，下一輪重新檢查。'); }
    }
  }
}

@Controller('public/tasks/drafts')
export class GuestDeliveryController {
  constructor(private readonly delivery: DraftDelivery) {}
  @Get('push-key')
  key() { return this.delivery.publicKey(); }

  @Post('reminders/test-push')
  test(@Headers('x-anon-token') token: string, @Body(new ZodValidationPipe(TestDevice)) body: { device: string }) {
    if (!z.string().uuid().safeParse(token).success) throw new ForbiddenException();
    return this.delivery.testPush('public:' + token, body.device);
  }

  @Post('push-received')
  received(@Body(new ZodValidationPipe(TestReceipt)) body: { id: string }) {
    return this.delivery.displayed(body.id);
  }

  @Get('reminders')
  read(@Headers('x-anon-token') token: string) { return this.delivery.guest(token); }

  @Put('reminders')
  save(@Headers('x-anon-token') token: string, @Body(new ZodValidationPipe(ReminderInput)) input: Settings) {
    return this.delivery.guest(token, input);
  }
}
