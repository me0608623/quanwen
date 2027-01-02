import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { CryptoService } from '../common/crypto.service';
import { mailBudget, retryDelay } from './mail-policy';
import { activeMember, liveSession } from './member-security';
import { contactProof, challengeDigest, issueChallenge, type Purpose } from './member-challenge';

const endpoint = 'https://api.resend.com/emails';
const site = 'https://quanwen.tw';
export function mailReady() {
  return !!process.env.QW_MEMBER_MAIL_KEY?.trim();
}

// The caller cannot supply a sender, a redirect, or a custom message. The
// browser reads the fragment, so neither proxy nor web server receives it on GET.
async function dispatch(
  to: string,
  purpose: Purpose,
  challenge: ReturnType<typeof issueChallenge>,
  contact = false,
) {
  if (!mailReady()) return { status: 503 };
  const verify = purpose === 'verify';
  const action = verify ? '驗證電子郵件' : '重設密碼';
  const url = site + '/auth/' + (verify ? 'verify-email' : 'reset-password') + '#' + challenge.code;
  const text = contact
    ? [
        '券問 QuanWen',
        '請在已登入的券問個人資料頁輸入以下驗證碼，以確認聯絡信箱。',
        challenge.code.slice(0, 10),
        '驗證碼 30 分鐘內有效，限用一次。請勿提供給他人。若未申請，請忽略此信。',
      ].join('\n')
    : [
        '券問 QuanWen',
        '',
        verify ? '請確認這是你本人註冊的券問會員帳號。' : '我們收到你的密碼重設申請。',
        '請在 ' + challenge.ttlMinutes + ' 分鐘內開啟以下連結，於 quanwen.tw 完成' + action + '。',
        '',
        url,
        '',
        '這個連結只能使用一次，請勿轉傳。若你並未提出申請，請忽略這封信。',
      ].join('\n');
  try {
    const res = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + process.env.QW_MEMBER_MAIL_KEY!.trim(),
        'Idempotency-Key': 'member-' + challenge.digest,
      },
      body: JSON.stringify({
        from: '券問 QuanWen <account@mail.quanwen.tw>',
        to: [to],
        subject: '券問｜' + action,
        text,
      }),
    });
    if (!res.ok) {
      const hint = res.headers.get('retry-after') ?? undefined;
      await res.body?.cancel().catch(() => {});
      return { status: res.status, hint };
    }
    const result = (await res.json()) as { id?: unknown };
    return { status: typeof result.id === 'string' && result.id.length > 0 ? 200 : 502 };
  } catch {
    return { status: 0 };
  }
}

export async function deliverMemberMail(...args: Parameters<typeof dispatch>) {
  return (await dispatch(...args)).status === 200;
}

let cipher: CryptoService | undefined;
function vault() {
  return (cipher ??= new CryptoService());
}
const workers = new WeakMap<AppDb, () => void>();

export async function issueMail(
  db: AppDb,
  purpose: Purpose,
  email: string,
  contact?: { id: string; sid: string },
) {
  if (!mailReady()) return 'unavailable';
  const challenge = issueChallenge(purpose);
  const verify = purpose === 'verify';
  const digest = verify ? sql`email_verification_token` : sql`password_reset_token`;
  const expires = verify ? sql`email_verification_expires_at` : sql`password_reset_expires_at`;
  const queued = await db.transaction(async (tx) => {
    await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext('qw_member_mail'))`);
    const { used, monthly } = (
      await tx.execute<{ used: number; monthly: number }>(sql`
      SELECT count(*) FILTER(WHERE created>=now()-interval '24 hours')::int AS used,
        count(*)::int AS monthly FROM member_mail WHERE created>=now()-interval '31 days'`)
    ).rows[0];
    const budget = mailBudget(used, monthly, purpose);
    if (!budget.allowed) return 'unavailable';
    if (contact) await tx.execute(sql`DELETE FROM member_contacts WHERE expires<=now()`);
    const { rows } = await tx.execute<{ id: string }>(
      contact
        ? sql`
      INSERT INTO member_contacts(user_id,digest,destination,proof,expires)
      SELECT id,${challenge.digest},${email},${contactProof(contact.id, challenge.code.slice(0, 10))},now()+interval '30 minutes'
      FROM users WHERE id=${contact.id} AND password_hash IS NULL AND NOT email_verified
        AND ${activeMember} AND ${liveSession(contact.sid)} AND NOT EXISTS(SELECT 1 FROM users WHERE email=${email})
      ON CONFLICT(user_id) DO UPDATE SET digest=excluded.digest,destination=excluded.destination,
        proof=excluded.proof,expires=excluded.expires,attempts=0 WHERE member_contacts.expires<=now()+interval '29 minutes'
      RETURNING user_id AS id`
        : sql`
    UPDATE users SET ${digest}=${challenge.digest}, ${expires}=now()+${challenge.ttlMinutes}::int*interval '1 minute'
    WHERE email=${email} AND status='active' AND deleted_at IS NULL AND password_hash IS NOT NULL
    AND role IN ('surveyor','respondent') AND NOT EXISTS (SELECT 1 FROM beta_seats s WHERE s.user_id=users.id)
    AND (${expires} IS NULL OR ${expires}<=now()+${challenge.ttlMinutes - 1}::int*interval '1 minute')
    AND ${verify ? sql`NOT email_verified` : sql`true`} RETURNING id`,
    );
    if (!rows.length) return 'unchanged';
    const sealed = vault().encrypt(challenge.code);
    await tx.execute(sql`INSERT INTO member_mail(digest,user_id,purpose,sealed,expires)
      VALUES(${challenge.digest},${rows[0].id},${purpose},${sealed},now()+${challenge.ttlMinutes}::int*interval '1 minute')`);
    const next = mailBudget(used + 1, monthly + 1, purpose);
    if (next.level > budget.level) console.warn('Member mail quota', next.level);
    return 'queued';
  });
  if (queued === 'queued') workers.get(db)?.();
  return queued;
}
type Letter = {
  digest: string;
  purpose: Purpose;
  sealed: string;
  attempts: number;
  lease: string;
  email: string | null;
  contact: boolean;
};
export async function drainOne(db: AppDb) {
  if (!mailReady()) return false;
  // A crashed sender loses its lease. A reclaimed message always uses the same provider key.
  const row = (
    await db.execute<Letter>(sql`
    WITH claimed AS (
      UPDATE member_mail SET state='sending',lease=gen_random_uuid(),attempts=attempts+1,
        due=now()+interval '45 seconds' WHERE digest=(
          SELECT digest FROM member_mail WHERE state IN ('sending','queued') AND due<=now()
          ORDER BY due LIMIT 1 FOR UPDATE SKIP LOCKED)
        RETURNING *)
    SELECT c.digest,c.purpose,c.sealed,c.attempts,c.lease,ct.user_id IS NOT NULL AS contact,
      (SELECT COALESCE(ct.destination,email) FROM users WHERE id=c.user_id AND ${activeMember} AND c.expires>now() AND (
        (ct.user_id IS NOT NULL AND password_hash IS NULL AND NOT email_verified AND ct.expires>now())
        OR (c.purpose='verify' AND NOT email_verified AND email_verification_token=c.digest AND email_verification_expires_at>now())
        OR (c.purpose='reset' AND password_reset_token=c.digest AND password_reset_expires_at>now()))) AS email
    FROM claimed c LEFT JOIN member_contacts ct ON ct.user_id=c.user_id AND ct.digest=c.digest`)
  ).rows[0];
  if (!row) return false;
  const { digest, purpose, email, attempts, lease } = row;
  let status = 0,
    delay: number | null = null;
  if (email && attempts <= 4) {
    try {
      const code = vault().decrypt(row.sealed);
      if (challengeDigest(purpose, code) !== digest) throw Error();
      const result = await dispatch(
        email,
        purpose,
        { code, digest, ttlMinutes: purpose === 'verify' ? 30 : 15 },
        row.contact,
      );
      status = result.status;
      delay = retryDelay(attempts, status, result.hint);
    } catch {
      status = 422;
    }
  }
  const state = !email ? 'obsolete' : status === 200 ? 'sent' : delay === null ? 'failed' : 'queued';
  await db.execute(sql`UPDATE member_mail SET state=${state},status=${status},lease=NULL,
    sealed=CASE WHEN ${state === 'queued'} THEN sealed ELSE NULL END,
    due=LEAST(expires,now()+${delay ?? 0}::int*interval '1 second') WHERE digest=${digest} AND lease=${lease}`);
  if (state === 'failed' || state === 'queued') console.warn('Member mail delivery', state, status, attempts);
  return true;
}

// Run at startup and after a committed reservation. Idle queues do not keep Neon awake.
export function startMail(db: AppDb) {
  if (workers.has(db) || !mailReady()) return;
  let busy = false,
    again = false,
    timer: NodeJS.Timeout | undefined;
  function wake() {
    if (busy) {
      again = true;
      return;
    }
    if (timer) clearTimeout(timer);
    busy = true;
    void pump();
  }
  async function pump() {
    let wait: number | null = 30000;
    try {
      if (await drainOne(db)) wait = 1000;
      else
        wait = (
          await db.execute<{
            ms: number | null;
          }>(sql`SELECT ceil(extract(epoch FROM min(due)-now())*1000)::int AS ms
        FROM member_mail WHERE state IN ('queued','sending')`)
        ).rows[0].ms;
    } catch {
      console.warn('Member mail queue unavailable');
    } finally {
      busy = false;
      if (again) {
        again = false;
        wait = 1000;
      }
      if (wait !== null) timer = setTimeout(wake, Math.max(250, wait)).unref();
    }
  }
  workers.set(db, wake);
  wake();
}
