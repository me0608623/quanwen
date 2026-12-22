import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { Interval } from '@nestjs/schedule';
import { randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { DB, type AppDb } from '../db';
import { Campaigns, digest, locked } from './campaigns';
import { collectGoogle } from './statistics-store';
import { layout, logSync, observe } from './source-watch';
import { loadSheet } from './sheets';
import { maintain } from './review';
import * as google from './google-client';

type Connection = {
  id: string;
  form_id: string;
  question_id: string;
  token_box: string;
  link: string;
  cursor_token: string | null;
  page_from: Date;
  lease: string;
  sync_start: Date;
  collecting: boolean;
  research: boolean;
  sheet: boolean;
};
const failure = '同步未完成，系統將重試。請確認表單仍可存取，必要時重新授權。';
@Injectable()
export class GoogleSync {
  constructor(
    @Inject(DB) private readonly db: AppDb,
    private readonly campaigns: Campaigns,
  ) {}
  async start(owner: string, id: string, editor: string) {
    const sheetId = editor.match(
      /^https:\/\/docs\.google\.com\/spreadsheets\/(?:u\/\d+\/)?d\/([\w-]+)\/edit(?:[?#].*)?$/,
    )?.[1];
    const formId =
      sheetId ??
      editor.match(/^https:\/\/docs\.google\.com\/forms\/(?:u\/\d+\/)?d\/([\w-]+)\/edit(?:[?#].*)?$/)?.[1];
    if (!formId) throw new BadRequestException('請提供 Google 表單或試算表編輯網址，結尾為 /edit');
    const state = randomBytes(32).toString('hex'),
      verifier = randomBytes(48).toString('base64url');
    const url = google.authorizeUrl(state, verifier, !!sheetId);
    await this.db.transaction(async (tx) => {
      const c = await locked(tx, id, owner);
      if (c.sheet !== !!sheetId) throw new BadRequestException('請確認核對方式與編輯網址相符');
      if (!c.google || c.settled_at) throw new ConflictException('此活動無法連接 Google');
      await tx.execute(sql`UPDATE external_campaigns SET grant_id=NULL WHERE id=${id}`);
      await tx.execute(sql`INSERT INTO external_consent(campaign,state_hash,form_id,verifier,expires_at)
        VALUES(${id},${digest(state)},${formId},${verifier},now()+interval '10 minutes')
        ON CONFLICT(campaign) DO UPDATE SET state_hash=excluded.state_hash,form_id=excluded.form_id,
        verifier=excluded.verifier,expires_at=excluded.expires_at`);
    });
    return { url };
  }
  async complete(owner: string, state: string, code: string) {
    const grant = randomUUID();
    const pending = await this.db.transaction(async (tx) => {
      const [c] = (
        await tx.execute<{
          id: string;
          link: string;
          sheet: boolean;
          research: boolean;
        }>(sql`SELECT c.id,c.link,c.sheet,c.research FROM external_campaigns c
        JOIN external_consent p ON c.id=p.campaign WHERE c.owner_id=${owner} AND c.settled_at IS NULL
        AND p.state_hash=${digest(state)} AND p.expires_at>now() FOR UPDATE OF c`)
      ).rows;
      if (!c) throw new BadRequestException('授權已過期或已使用，請重新開始');
      const [p] = (
        await tx.execute<{ form_id: string; verifier: string }>(sql`DELETE FROM external_consent
        WHERE campaign=${c.id} AND state_hash=${digest(state)} RETURNING form_id,verifier`)
      ).rows;
      if (!p) throw new ConflictException('授權已使用');
      await tx.execute(sql`UPDATE external_campaigns SET grant_id=${grant} WHERE id=${c.id}`);
      return { ...c, ...p };
    });
    try {
      const t = await google.token(
        {
          grant_type: 'authorization_code',
          code,
          code_verifier: pending.verifier,
        },
        pending.sheet,
      );
      if (!t.refresh_token) throw new BadRequestException('未取得離線授權，請重新同意讀取表單及回覆');
      const { id: question, columns } = pending.sheet
        ? await loadSheet(pending.form_id, t.access_token, pending.research, true)
        : await google.checkForm(pending.form_id, t.access_token, pending.link, true, pending.research);
      const outline = columns.reduce(
        (counts, col) => {
          counts[col.kind] = (counts[col.kind] ?? 0) + 1;
          return counts;
        },
        {} as Record<string, number>,
      );
      const box = google.seal(pending.id, t.refresh_token);
      await this.db.transaction(async (tx) => {
        // A verified owner may reuse their own settled form. Keep its audit reference.
        // The existing unique constraint still prevents concurrent campaigns.
        await tx.execute(sql`UPDATE external_campaigns SET archived_form_id=form_id,form_id=NULL
        WHERE form_id=${pending.form_id} AND id<>${pending.id} AND owner_id=${owner} AND sheet=${pending.sheet} AND settled_at IS NOT NULL`);
        const saved = await tx.execute(sql`UPDATE external_campaigns SET token_box=${box},
        grant_at=now(),grant_notified=false,
        grant_expires=now()+${t.refresh_token_expires_in ?? null}::int8*interval '1 second',
        sync_pages=0,sync_rows=0,
        source_layout=coalesce(source_layout,${JSON.stringify(layout(columns))}::jsonb),sync_failures=0,source_scan=NULL,form_id=${pending.form_id},question_id=${question},form_outline=${JSON.stringify(outline)}::jsonb,last_sync=NULL,next_sync=now(),sync_error=NULL,grant_id=NULL,
        lease=NULL,lease_until=NULL,cursor_token=NULL
        WHERE id=${pending.id} AND grant_id=${grant} AND settled_at IS NULL
        AND (form_id IS NULL OR form_id=${pending.form_id}) RETURNING id`);
        if (!saved.rows.length) throw new ConflictException('活動或授權已變更');
        await logSync(tx, pending.id, { status: '已連線' });
      });
      return { id: pending.id };
    } catch (error) {
      if (error instanceof BadRequestException || error instanceof ConflictException) throw error;
      const e = error as { cause?: { code?: string }; code?: string };
      if (e?.cause?.code === '23505' || e?.code === '23505')
        throw new ConflictException('此表單已連接其他活動');
      throw new BadRequestException('未完成 Google 授權，請確認表單權限後重試');
    }
  }
  async disconnect(owner: string, id: string) {
    await this.db.transaction(async (tx) => {
      await locked(tx, id, owner);
      await tx.execute(sql`DELETE FROM external_consent WHERE campaign=${id}`);
      await tx.execute(sql`UPDATE external_campaigns SET token_box=NULL,lease=NULL,lease_until=NULL,
        grant_id=NULL,cursor_token=NULL,sync_error=NULL WHERE id=${id}`);
      await logSync(tx, id, { status: '已中斷' });
    });
    return { disconnected: true };
  }

  // Do not hold database locks while waiting for Google. Fence stale workers
  // after disconnection, re-authorization or worker death with a lease UUID.
  async sync(id: string, owner?: string, replay = false) {
    const lease = randomUUID();
    const full = sql`(${replay} OR (cursor_token IS NULL AND (sheet OR last_scan IS NULL OR last_scan<now()-interval '1 day' OR last_sync IS NULL OR (last_sync<deadline AND now()>=deadline))))`;
    const [c] = (
      await this.db.execute<Connection>(sql`UPDATE external_campaigns SET
      lease=${lease},lease_until=now()+interval '90 seconds',
      last_sync=CASE WHEN ${replay} THEN NULL ELSE last_sync END,
      cursor_token=CASE WHEN ${replay} THEN NULL ELSE cursor_token END,
      sync_start=CASE WHEN ${replay} OR cursor_token IS NULL THEN now() ELSE sync_start END,
      source_scan=CASE WHEN ${full} THEN ${lease}::uuid WHEN cursor_token IS NOT NULL THEN source_scan ELSE NULL END,
      page_from=CASE WHEN ${full} THEN created_at WHEN cursor_token IS NULL THEN coalesce(last_sync-interval '5 minutes',created_at)
        ELSE page_from END
      WHERE id=${id} AND token_box IS NOT NULL AND settled_at IS NULL
      AND (lease IS NULL OR lease_until<now())
      ${owner ? sql`AND owner_id=${owner}` : sql`AND next_sync<=now()`}
      RETURNING id,form_id,question_id,token_box,link,sheet,cursor_token,page_from,lease,sync_start,research,statistics IS NOT NULL AS collecting`)
    ).rows;
    if (!c) throw new ConflictException('連線未啟用或正在同步');
    try {
      const t = await google.token(
        {
          grant_type: 'refresh_token',
          refresh_token: google.open(id, c.token_box),
        },
        c.sheet,
      );
      const sheet = c.sheet
        ? await loadSheet(c.form_id, t.access_token, c.research, false, c.cursor_token)
        : null;
      const { id: question, columns } =
        sheet ?? (await google.checkForm(c.form_id, t.access_token, c.link, true, c.research));
      if (question !== c.question_id) throw new BadRequestException('識別碼題目已變更，請重新授權');
      const page =
        sheet ??
        (await google.readPage(c.form_id, t.access_token, question, c.page_from, c.cursor_token, true));
      return await this.db.transaction(async (tx) => {
        const current = await locked(tx, id);
        if (current.lease !== lease || current.settled_at) throw new ConflictException('同步已取消');
        const { state, notify } = await observe(
          tx,
          current,
          columns,
          page.items,
          current.source_scan,
          !page.cursor,
          sheet?.mapping,
        );
        current.source_status = state;
        const result = await this.campaigns.verify(tx, current, page.items, Boolean(page.cursor), columns);
        if (current.statistics) await collectGoogle(tx, id, current.statistics, columns, page.items, current);
        // settle() clears the database cursor on the final page.
        await tx.execute(sql`UPDATE external_campaigns SET
          sync_pages=CASE WHEN ${Boolean(current.cursor_token)} THEN sync_pages+1 ELSE 1 END,
          sync_rows=CASE WHEN ${Boolean(current.cursor_token)} THEN sync_rows+${page.items.length}::int ELSE ${page.items.length}::int END,
          lease=NULL,lease_until=NULL,sync_error=NULL,cursor_token=${result.closed ? null : page.cursor},
          last_sync=${page.cursor ? sql`last_sync` : sql`sync_start`},
          next_sync=${page.cursor ? sql`now()` : sql`now()+interval '5 minutes'`}
          WHERE id=${id}`);
        await logSync(
          tx,
          id,
          {
            ...state,
            rows: page.items.length,
            status: page.cursor ? '分頁同步' : current.source_scan ? '完整掃描' : '增量同步',
            accepted: result.accepted,
            held: result.held ?? 0,
          },
          notify,
        );
        return { ...result, more: !result.closed && !!page.cursor };
      });
    } catch (e) {
      const reset = e instanceof google.RestartScan || e instanceof google.NeedsGrant;
      const message = e instanceof BadRequestException ? e.message : failure;
      await this.db.transaction(async (tx) => {
        const [failed] = (
          await tx.execute<{ n: number }>(sql`UPDATE external_campaigns SET lease=NULL,lease_until=NULL,
        token_box=CASE WHEN ${e instanceof google.NeedsGrant} THEN NULL ELSE token_box END,
        sync_error=${message},cursor_token=CASE WHEN ${reset} THEN NULL ELSE cursor_token END,
        last_sync=CASE WHEN ${reset} THEN NULL ELSE last_sync END,sync_failures=sync_failures+1,
        next_sync=now()+least(60,power(2,least(sync_failures,6))) * interval '1 minute'
        WHERE id=${id} AND lease=${lease} RETURNING sync_failures AS n`)
        ).rows;
        if (failed)
          await logSync(
            tx,
            id,
            { status: e instanceof google.NeedsGrant ? '請重新授權' : '等待重試', message },
            e instanceof google.NeedsGrant || [1, 3, 6].includes(failed.n),
          );
      });
      throw new ServiceUnavailableException(message);
    }
  }
  async warnGrants() {
    await this.db.execute(sql`WITH upcoming AS (
      UPDATE external_campaigns SET grant_notified=true WHERE token_box IS NOT NULL AND NOT grant_notified
        AND settled_at IS NULL AND grant_expires<=now()+interval '24 hours'
        RETURNING id,owner_id
    ) INSERT INTO notifications(user_id,type,title,body,metadata)
      SELECT owner_id,'system','Google 讀取授權即將到期','請至外部問卷重新授權原來源，以便繼續同步。',
       jsonb_build_object('campaign',id,'href','/dashboard/external') FROM upcoming`);
  }
  private running = false;
  @Interval(60000)
  async tick() {
    if (this.running) return;
    this.running = true;
    try {
      await this.db.execute(sql`DELETE FROM external_consent WHERE expires_at<=now()`);
      await this.warnGrants().catch(() => Logger.warn('Google expiry check deferred'));
      await maintain(this.db).catch(() => Logger.warn('External reconciliation deferred'));
      const due = await this.db.execute<{ id: string }>(sql`SELECT id FROM external_campaigns
        WHERE settled_at IS NULL AND token_box IS NOT NULL AND next_sync<=now()
        AND (lease IS NULL OR lease_until<now()) ORDER BY next_sync LIMIT 12`);
      // Give each campaign one turn before draining a short burst of additional pages.
      const queue = [...due.rows],
        stop = Date.now() + 40000;
      for (let calls = 0; queue.length && calls < 16 && Date.now() < stop; calls++) {
        const c = queue.shift()!;
        try {
          if ((await this.sync(c.id)).more) queue.push(c);
        } catch {
          Logger.warn('Google sync deferred');
        }
      }
      const closing = await this.db.execute<{ id: string }>(sql`SELECT id FROM external_campaigns c
        WHERE settled_at IS NULL AND deadline<=now()
         AND NOT EXISTS(SELECT 1 FROM external_tickets t WHERE t.campaign=c.id AND review_state IN ('pending','appealed','declined'))
         AND (
          (NOT google AND deadline<=now()-interval '24 hours') OR last_sync>=deadline OR
          NOT EXISTS(SELECT 1 FROM external_tickets WHERE campaign=c.id))
        ORDER BY deadline LIMIT 50`);
      for (const c of closing.rows)
        await this.campaigns.finish(c.id).catch(() => Logger.warn('External settlement deferred'));
    } finally {
      this.running = false;
    }
  }
}
