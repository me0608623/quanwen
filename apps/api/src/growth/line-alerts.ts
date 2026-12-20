import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Cron } from '@nestjs/schedule';
import { createHash, createHmac, randomBytes, randomInt, timingSafeEqual } from 'node:crypto';
import { raw, type RequestHandler } from 'express';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { CryptoService } from '../common/crypto.service';
import { DB, type AppDb } from '../db';
import { ResponsesService } from '../responses/responses.service';

export const Topics = z
  .object({ tasks: z.boolean(), match: z.boolean(), reward: z.boolean(), coupon: z.boolean() })
  .strict();
type Topics = z.infer<typeof Topics>;
type Topic = keyof Topics;
const noTopics = { tasks: false, match: false, reward: false, coupon: false };
const messages: Record<Topic, string> = {
  tasks: '有新的可填問卷，請到券問查看。',
  match: '有新的互填配對，請到券問確認期限。',
  reward: '問幣獎勵已入帳，請到券問錢包查看。',
  coupon: '有優惠券將在 3 天內到期，請到券問優惠券夾查看。',
};
const channel = () => ({
  account: process.env.LINE_OFFICIAL_ACCOUNT_ID?.trim() ?? '',
  token: process.env.LINE_MESSAGING_CHANNEL_ACCESS_TOKEN?.trim() ?? '',
  secret: process.env.LINE_MESSAGING_CHANNEL_SECRET?.trim() ?? '',
});
const ready = () =>
  /^@[A-Za-z0-9._-]+$/.test(channel().account) &&
  channel().token.length >= 20 &&
  channel().secret.length >= 16;
const digest = (s: string) => createHash('sha256').update(s).digest('hex');
const proof = (user: string, pin: string) =>
  createHmac('sha256', channel().secret)
    .update(user + '|' + pin)
    .digest('hex');
type Link = { user_id: string; topics: Topics; since: Date; peer_cipher: string };
type Event = { topic: Topic; key: string; end: Date };
const lineMessage = (kind: 'reply' | 'push', body: object, retry?: string) =>
  fetch('https://api.line.me/v2/bot/message/' + kind, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
    headers: {
      'Content-Type': 'application/json',
      Authorization: 'Bearer ' + channel().token,
      ...(retry ? { 'X-Line-Retry-Key': retry } : {}),
    },
    body: JSON.stringify(body),
  });
@Injectable()
export class LineAlerts {
  private log = new Logger(LineAlerts.name);
  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly crypto: CryptoService,
    private readonly responses: ResponsesService,
  ) {}
  async status(user: string) {
    const {
      rows: [link],
    } = await this.db.execute<{ topics: Topics }>(
      sql`SELECT topics FROM line_subscriptions WHERE user_id=${user}`,
    );
    return {
      available: ready(),
      linked: !!link,
      topics: link?.topics ?? noTopics,
      account: ready() ? channel().account : null,
    };
  }
  async start(user: string) {
    if (!ready()) throw new ServiceUnavailableException('LINE 通知尚未開通。');
    if ((await this.status(user)).linked) throw new ConflictException('這個帳號已完成綁定。');
    const nonce = randomBytes(16).toString('hex');
    await this.db.execute(sql`INSERT INTO line_challenges(user_id,token_hash,expires_at)
    VALUES(${user},${digest(nonce)},now()+interval '10 minutes')
    ON CONFLICT(user_id) DO UPDATE SET token_hash=excluded.token_hash,expires_at=excluded.expires_at,
    peer_cipher=NULL,pin_hash=NULL,attempts=0`);
    const message = '券問綁定 ' + nonce;
    return {
      message,
      url:
        'https://line.me/R/oaMessage/' +
        encodeURIComponent(channel().account) +
        '/?' +
        encodeURIComponent(message),
    };
  }
  async finish(user: string, pin: string, topics: Topics) {
    if (!ready()) throw new ServiceUnavailableException('LINE 通知尚未開通。');
    const linked = await this.db.transaction(async (tx) => {
      const {
        rows: [r],
      } = await tx.execute<{
        peer_cipher: string;
        pin_hash: string;
      }>(sql`UPDATE line_challenges SET attempts=attempts+1
      WHERE user_id=${user} AND expires_at>now() AND attempts<5 AND pin_hash IS NOT NULL RETURNING peer_cipher,pin_hash`);
      if (!r || r.pin_hash !== proof(user, pin)) return false;
      const peer = this.crypto.decrypt(r.peer_cipher);
      const result = await tx.execute(sql`INSERT INTO line_subscriptions(user_id,peer_key,peer_cipher,topics)
      VALUES(${user},${digest(peer)},${r.peer_cipher},${JSON.stringify(topics)}::jsonb)
      ON CONFLICT DO NOTHING RETURNING user_id`);
      await tx.execute(sql`DELETE FROM line_challenges WHERE user_id=${user}`);
      return !!result.rows.length;
    });
    if (!linked) throw new BadRequestException('綁定失敗。請確認驗證碼、時效和 LINE 帳號是否已綁定。');
    return this.status(user);
  }
  async preferences(user: string, topics: Topics) {
    await this.db.transaction(async (tx) => {
      const updated =
        await tx.execute(sql`UPDATE line_subscriptions SET topics=${JSON.stringify(topics)}::jsonb,
      since=CASE WHEN topics<>${JSON.stringify(topics)}::jsonb THEN now() ELSE since END
      WHERE user_id=${user} RETURNING user_id`);
      if (!updated.rows.length) throw new ConflictException('請先綁定 LINE。');
      await tx.execute(sql`UPDATE line_outbox SET state='cancelled' WHERE user_id=${user} AND state='ready'
      AND (${JSON.stringify(topics)}::jsonb->>topic)='false'`);
    });
    return this.status(user);
  }
  async unlink(user: string) {
    await this.db.transaction(async (tx) => {
      await tx.execute(sql`DELETE FROM line_challenges WHERE user_id=${user}`);
      await tx.execute(sql`DELETE FROM line_subscriptions WHERE user_id=${user}`);
    });
    return { ok: true };
  }
  // Dedicated, signed callback. The body never passes through analytics or request logs.
  webhook(): RequestHandler {
    const parse = raw({ type: 'application/json', limit: '128kb', inflate: false });
    return (req, res, next) => {
      if (req.method !== 'POST' || req.path !== '/line/events') return next();
      res.setHeader('Cache-Control', 'no-store');
      if (!ready()) return res.sendStatus(404);
      parse(req, res, async (err) => {
        if (err || !Buffer.isBuffer(req.body)) return res.sendStatus(400);
        try {
          await this.receive(req.body, req.get('x-line-signature') ?? '');
          return res.sendStatus(200);
        } catch (error) {
          return res.sendStatus(error instanceof BadRequestException ? 400 : 503);
        }
      });
    };
  }
  async receive(bytes: Buffer, signature: string) {
    const expected = createHmac('sha256', channel().secret).update(bytes).digest();
    const received = Buffer.from(signature, 'base64');
    if (!ready() || received.length !== expected.length || !timingSafeEqual(received, expected))
      throw new BadRequestException();
    const { events } = JSON.parse(bytes.toString('utf8'));
    if (!Array.isArray(events)) throw new BadRequestException();
    for (const e of events) {
      const peer = e.source?.userId;
      if (e.source?.type !== 'user' || typeof peer !== 'string' || !/^U[0-9a-f]{32}$/i.test(peer)) continue;
      if (e.type === 'unfollow') {
        await this.db.execute(sql`DELETE FROM line_subscriptions WHERE peer_key=${digest(peer)}`);
        continue;
      }
      if (e.type !== 'message' || e.message?.type !== 'text' || !e.replyToken) continue;
      const code = /^券問綁定 ([a-f0-9]{32})$/.exec(e.message.text)?.[1];
      if (!code) continue;
      const pin = String(randomInt(100000, 1000000));
      const hash = digest(code);
      const user = await this.db.transaction(async (tx) => {
        const {
          rows: [pending],
        } = await tx.execute<{ user_id: string }>(sql`SELECT user_id FROM line_challenges
        WHERE token_hash=${hash} AND expires_at>now() AND pin_hash IS NULL FOR UPDATE`);
        if (!pending) return;
        await tx.execute(sql`UPDATE line_challenges SET peer_cipher=${this.crypto.encrypt(peer)},pin_hash=${proof(pending.user_id, pin)}
        WHERE token_hash=${hash}`);
        return pending.user_id;
      });
      if (!user) continue;
      const reply = await lineMessage('reply', {
        replyToken: e.replyToken,
        messages: [{ type: 'text', text: '券問通知驗證碼 ' + pin + '。請在原頁面輸入，切勿轉交他人。' }],
      }).catch(() => null);
      if (!reply?.ok) {
        await this.db.execute(sql`DELETE FROM line_challenges WHERE token_hash=${hash}`);
        throw new ServiceUnavailableException();
      }
    }
  }
  async events(link: Link): Promise<Event[]> {
    const { user_id: user, topics, since } = link;
    const events: Event[] = [];
    const from = new Date(Math.max(+new Date(since), Date.now() - 24 * 3600000)).toISOString();
    const tomorrow = new Date(Date.now() + 23 * 3600000);
    if (topics.tasks) {
      const fresh = (await this.responses.getAvailableSurveys(user)).filter(
        (s) => s.publishedAt && +new Date(s.publishedAt) >= Date.parse(from),
      );
      if (fresh.length) {
        const latest = fresh.map((s) => new Date(s.publishedAt!).getTime()).sort((a, b) => b - a)[0];
        events.push({
          topic: 'tasks',
          key: new Date(latest + 8 * 3600000).toISOString().slice(0, 10),
          end: tomorrow,
        });
      }
    }
    if (topics.match) {
      const { rows } = await this.db.execute<{
        id: string;
        expires_at: Date;
      }>(sql`SELECT id,expires_at FROM mutual_pairs
      WHERE (a_user_id=${user} OR b_user_id=${user}) AND status='matched' AND expires_at>now() AND matched_at>=${from}::timestamptz`);
      for (const r of rows)
        events.push({
          topic: 'match',
          key: r.id,
          end: new Date(Math.min(+tomorrow, +new Date(r.expires_at))),
        });
    }
    if (topics.reward) {
      const { rows } = await this.db.execute<{
        id: string;
      }>(sql`SELECT id FROM transactions WHERE user_id=${user}
      AND type='reward_in' AND status='success' AND completed_at>=${from}::timestamptz`);
      for (const r of rows) events.push({ topic: 'reward', key: r.id, end: tomorrow });
    }
    if (topics.coupon) {
      const { rows } = await this.db.execute<{
        id: string;
        expires_at: Date;
      }>(sql`SELECT id,expires_at FROM user_coupons
      WHERE user_id=${user} AND status='active' AND expires_at>now() AND expires_at<=now()+interval '3 days'`);
      for (const r of rows) events.push({ topic: 'coupon', key: r.id, end: new Date(r.expires_at) });
    }
    return events;
  }
  private async deliver(link: Link, item: Event) {
    const user = link.user_id;
    const {
      rows: [job],
    } = await this.db.execute<{ id: string; attempts: number }>(sql`INSERT INTO line_outbox AS q
    (user_id,topic,event_key,expires_at,due_at,attempts) SELECT user_id,${item.topic},${item.key},${item.end.toISOString()}::timestamptz,now()+interval '2 minutes',1
      FROM line_subscriptions WHERE user_id=${user} AND peer_cipher=${link.peer_cipher} AND (topics->>${item.topic}::text)='true'
    ON CONFLICT(user_id,topic,event_key) DO UPDATE SET attempts=q.attempts+1,due_at=now()+interval '5 minutes'
     WHERE q.state='ready' AND q.due_at<=now() AND q.attempts<5 AND q.expires_at>now() RETURNING id,attempts`);
    if (!job) return;
    const result = await lineMessage(
      'push',
      { to: this.crypto.decrypt(link.peer_cipher), messages: [{ type: 'text', text: messages[item.topic] }] },
      job.id,
    ).catch(() => null);
    const accepted =
      result?.ok || (result?.status === 409 && result.headers.has('x-line-accepted-request-id'));
    const state = accepted
      ? 'accepted'
      : job.attempts >= 5 || (result && result.status < 500 && ![408, 429].includes(result.status))
        ? 'failed'
        : 'ready';
    await this.db
      .execute(sql`UPDATE line_outbox SET state=${state},sent_at=CASE WHEN ${state}::text='accepted' THEN now() END
   WHERE id=${job.id} AND state='ready'`);
  }
  @Cron('*/3 * * * *')
  async tick() {
    if (!ready() || process.env.QUANWEN_PREVIEW !== '1') return;
    await this.db.execute(sql`DELETE FROM line_challenges WHERE expires_at<=now()`);
    await this.db.execute(sql`DELETE FROM line_outbox WHERE expires_at<now()-interval '7 days'`);
    const { rows } = await this.db
      .execute<Link>(sql`SELECT user_id,peer_cipher,topics,since FROM line_subscriptions l
     JOIN users u ON l.user_id=u.id WHERE u.deleted_at IS NULL AND u.status='active'`);
    for (const link of rows)
      try {
        for (const event of await this.events(link)) await this.deliver(link, event);
      } catch {
        this.log.warn('LINE 通知待重試');
      }
  }
}
