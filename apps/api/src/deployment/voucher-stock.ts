import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../db';
import { activeMember, liveSession } from './member-security';
import { canonicalId } from './member-id';
import { noticeText } from './ops-policy';

export const VOUCHER_DDL = `
CREATE TABLE IF NOT EXISTS member_voucher_batches(
 id uuid PRIMARY KEY, lot text NOT NULL UNIQUE, issuer text NOT NULL,title text NOT NULL,
 face integer NOT NULL CHECK(face>0), cost integer NOT NULL CHECK(cost>0), terms text NOT NULL,
 released boolean NOT NULL DEFAULT false, enabled boolean NOT NULL DEFAULT false, created timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS member_voucher_surveys(
 batch uuid REFERENCES member_voucher_batches(id),survey_id uuid REFERENCES surveys(id),PRIMARY KEY(batch,survey_id)
);
CREATE TABLE IF NOT EXISTS member_voucher_stock(
 id uuid PRIMARY KEY, batch uuid NOT NULL REFERENCES member_voucher_batches(id),
 reference_digest text UNIQUE NOT NULL,url_digest text UNIQUE NOT NULL, sealed text NOT NULL,
 user_id uuid REFERENCES users(id), issued timestamptz,tx_id uuid UNIQUE REFERENCES transactions(id),
 voided timestamptz,void_tx uuid UNIQUE REFERENCES transactions(id),void_reason text,
 CHECK((voided IS NULL AND void_tx IS NULL AND void_reason IS NULL) OR
       (voided IS NOT NULL AND void_tx IS NOT NULL AND issued IS NOT NULL AND void_reason IS NOT NULL)),
 UNIQUE(batch,user_id),
 CHECK((issued IS NULL AND user_id IS NULL AND tx_id IS NULL) OR
       (issued IS NOT NULL AND user_id IS NOT NULL AND tx_id IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS voucher_history ON member_voucher_stock(user_id,issued DESC);
REVOKE ALL ON member_voucher_stock,member_voucher_batches,member_voucher_surveys FROM PUBLIC;
`;

function key() {
  const value = process.env.QW_VOUCHER_KEY;
  if (!value || !/^[0-9a-f]{64}$/.test(value)) throw new Error('Unavailable voucher key');
  return Buffer.from(value, 'hex');
}
function approvedUrl(value: string) {
  const u = new URL(value);
  const hosts = process.env.QW_VOUCHER_HOSTS?.split(',').map((h) => h.trim());
  if (
    !hosts?.includes(u.hostname) ||
    !/^[a-z0-9.-]+\.[a-z]{2,}$/.test(u.hostname) ||
    !value.startsWith('https://' + u.hostname + '/') ||
    u.username ||
    u.password ||
    u.port ||
    u.href !== value ||
    value.length < ('https://' + u.hostname + '/').length + 6
  )
    throw new Error('Invalid voucher URL');
  return value;
}
export function stockReady() {
  return !!process.env.QW_VOUCHER_HOSTS?.trim() && /^[0-9a-f]{64}$/.test(process.env.QW_VOUCHER_KEY || '');
}
function digest(v: string) {
  return createHash('sha256').update(v).digest('hex');
}
function seal(id: string, batch: string, url: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  cipher.setAAD(Buffer.from(batch + ':' + id));
  return Buffer.concat([
    iv,
    cipher.update(approvedUrl(url), 'utf8'),
    cipher.final(),
    cipher.getAuthTag(),
  ]).toString('base64');
}
export function openLink(row: { id: string; batch: string; sealed: string }) {
  const b = Buffer.from(row.sealed, 'base64');
  const d = createDecipheriv('aes-256-gcm', key(), b.subarray(0, 12));
  d.setAAD(Buffer.from(row.batch + ':' + row.id));
  d.setAuthTag(b.subarray(-16));
  return approvedUrl(Buffer.concat([d.update(b.subarray(12, -16)), d.final()]).toString('utf8'));
}
const label = z
  .string()
  .trim()
  .min(2)
  .max(64)
  .refine((t) => !!noticeText(t));
const batchInput = z.strictObject({
  lot: z.string().regex(/^[A-Za-z0-9_-]{3,48}$/),
  issuer: label,
  title: label,
  cost: z.number().int().min(1).max(10000),
  face: z.number().int().min(1).max(100),
  terms: z
    .string()
    .trim()
    .min(15)
    .max(300)
    .refine((t) => !!noticeText(t)),
  surveys: z.array(z.string().refine(canonicalId)).min(1).max(20),
  tickets: z
    .array(z.strictObject({ ref: z.string().trim().min(3).max(128), url: z.string().max(2048) }))
    .min(1)
    .max(20),
});

export async function manageStock(db: AppDb, actor: string, sid: string, b: Record<string, unknown>) {
  return db.transaction(async (tx) => {
    if (
      !(
        await tx.execute(sql`SELECT 1 FROM member_staff JOIN users ON users.id=user_id WHERE user_id=${actor}
 AND scope='owner' AND NOT disabled AND sid=${sid} AND until_at>clock_timestamp()
 AND ${activeMember} AND email_verified AND ${liveSession(sid)} FOR UPDATE OF member_staff`)
      ).rows.length
    )
      return;
    if (b.action === 'voucherInventory') {
      const batches = (
        await tx.execute(sql`SELECT b.id,b.lot,b.title,b.issuer,b.face,b.cost,b.enabled,b.terms,
 (SELECT json_agg(survey_id) FROM member_voucher_surveys WHERE batch=b.id) AS surveys,
 count(*)::int AS total,count(s.issued)::int AS issued,count(s.voided)::int AS voided,
 json_agg(json_build_object('id',s.id,'reference',s.reference_digest,'voided',s.voided)) FILTER(WHERE s.issued IS NOT NULL) AS receipts
 FROM member_voucher_batches b JOIN member_voucher_stock s ON s.batch=b.id GROUP BY b.id ORDER BY b.created DESC`)
      ).rows;
      return { ready: stockReady(), sales: process.env.QW_VOUCHER_SALES === '1', batches };
    }
    const audit = async (id: string, reason: string) =>
      tx.execute(sql`INSERT INTO member_audit(actor,action,subject,reason,state)
 VALUES(${actor},${String(b.action)},${id},${reason},'done')`);
    if (b.action === 'voucherVoid' && canonicalId(b.id) && b.confirm === '發行方已作廢') {
      if (typeof b.caseRef !== 'string' || !/^[A-Za-z0-9_-]{4,64}$/.test(b.caseRef)) return;
      const item = (
        await tx.execute<{
          user_id: string;
          cost: number;
        }>(sql`SELECT s.user_id,b.cost FROM member_voucher_stock s
        JOIN member_voucher_batches b ON b.id=s.batch JOIN transactions t ON t.id=s.tx_id
        WHERE s.id=${b.id} AND s.user_id<>${actor} AND s.voided IS NULL AND t.amount=b.cost
        AND t.user_id=s.user_id AND t.status='success' AND t.external_provider='member_voucher'
        AND t.external_ref=s.id::text FOR UPDATE OF s`)
      ).rows[0];
      if (!item) return;
      const { user_id: uid, cost } = item;
      if (
        !(
          await tx.execute(sql`UPDATE wallets SET cash_balance=cash_balance+${cost},version=version+1,updated_at=now()
      WHERE user_id=${uid} RETURNING id`)
        ).rows.length
      )
        return;
      const refund = (
        await tx.execute<{
          id: string;
        }>(sql`INSERT INTO transactions(user_id,type,amount,status,external_provider,external_ref,note,completed_at)
        VALUES(${uid},'refund',${cost},'success','voucher_void',${b.id},'發行方作廢退回問幣',now()) RETURNING id`)
      ).rows[0]!;
      await tx.execute(sql`INSERT INTO journal_entries(transaction_id,account_name,debit_amount,credit_amount)
        VALUES(${refund.id},'voucher_payable',${cost},0),(${refund.id},${'wallet_' + uid},0,${cost})`);
      await tx.execute(sql`UPDATE member_voucher_stock SET voided=now(),void_tx=${refund.id},void_reason=${digest(b.caseRef)},sealed=''
        WHERE id=${b.id}`);
      await audit(b.id, '發行方確認作廢，退回 ' + cost + ' 問幣');
      return { ok: true };
    }
    if (b.action === 'voucherSwitch' && canonicalId(b.id) && typeof b.enabled === 'boolean') {
      if (b.enabled && (!stockReady() || b.confirm !== '核准上架')) return;
      if (
        !(
          await tx.execute(sql`UPDATE member_voucher_batches SET enabled=${b.enabled}, released=released OR ${b.enabled} WHERE id=${b.id}
 AND enabled<>${b.enabled} RETURNING id`)
        ).rows.length
      )
        return;
      await audit(b.id, b.enabled ? '上架授權票券' : '暫停兌換');
      return { ok: true };
    }
    if (b.action !== 'voucherImport' || !stockReady() || b.confirm !== '已取得發放授權') return;
    const result = batchInput.safeParse(b.input);
    if (!result.success) return;
    const { lot, title, issuer, face, cost, terms, tickets, surveys } = result.data;
    const id = randomUUID();
    const stock = tickets.map((t) => {
      const ticket = randomUUID();
      return { ticket, ref: digest(t.ref), hash: digest(t.url), sealed: seal(ticket, id, t.url) };
    });
    // Only allow independently reviewed, completed fixed-reward campaigns.
    for (const survey of surveys) {
      if (
        !(
          await tx.execute(sql`SELECT 1 FROM surveys WHERE id=${survey} AND type='standard' AND status='closed'
 AND external_url IS NULL AND reward_mode='fixed' AND reward_points>0
 AND NOT EXISTS(SELECT 1 FROM member_holds WHERE survey_id=${survey}) FOR SHARE`)
        ).rows.length
      )
        return;
    }
    await tx.execute(sql`INSERT INTO member_voucher_batches(id,lot,title,issuer,face,cost,terms)
 VALUES(${id},${lot},${title},${issuer},${face},${cost},${terms})`);
    for (const survey of surveys)
      await tx.execute(sql`INSERT INTO member_voucher_surveys(batch,survey_id) VALUES(${id},${survey})`);
    for (const t of stock)
      await tx.execute(sql`INSERT INTO member_voucher_stock(id,batch,reference_digest,url_digest,sealed)
 VALUES(${t.ticket},${id},${t.ref},${t.hash},${t.sealed})`);
    await audit(id, '授權入庫 ' + stock.length + ' 張，尚未上架');
    return { ok: true };
  });
}
