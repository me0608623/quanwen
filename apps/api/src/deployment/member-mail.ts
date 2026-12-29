import { sql } from 'drizzle-orm';
import type { AppDb } from '../db';
import { issueChallenge, type Purpose } from './member-challenge';

const endpoint = 'https://api.resend.com/emails';
const site = 'https://quanwen.tw';
export function mailReady() {
  return !!process.env.QW_MEMBER_MAIL_KEY?.trim();
}

// The caller cannot supply a sender, a redirect, or a custom message. The
// browser reads the fragment, so neither proxy nor web server receives it on GET.
export async function deliverMemberMail(to: string, purpose: Purpose, challenge: ReturnType<typeof issueChallenge>) {
  if (!mailReady()) return false;
  const verify = purpose === 'verify';
  const action = verify ? '驗證電子郵件' : '重設密碼';
  const url = site + '/auth/' + (verify ? 'verify-email' : 'reset-password') + '#' + challenge.code;
  const text = [
    '券問 QuanWen', '',
    verify ? '請確認這是你本人註冊的券問會員帳號。' : '我們收到你的密碼重設申請。',
    '請在 ' + challenge.ttlMinutes + ' 分鐘內開啟以下連結，於 quanwen.tw 完成' + action + '。', '',
    url, '', '這個連結只能使用一次，請勿轉傳。若你並未提出申請，請忽略這封信。',
  ].join('\n');
  try {
    const res = await fetch(endpoint, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(8000),
      headers: {
        'Content-Type': 'application/json',
        Authorization: 'Bearer ' + process.env.QW_MEMBER_MAIL_KEY!.trim(),
        'Idempotency-Key': 'member-' + challenge.digest,
      },
      body: JSON.stringify({ from: '券問 QuanWen <account@mail.quanwen.tw>', to: [to], subject: '券問｜' + action, text }),
    });
    if (!res.ok) { await res.body?.cancel(); return false; }
    const result = await res.json() as { id?: unknown };
    return typeof result.id === 'string' && result.id.length > 0;
  } catch { return false; }
}

export async function issueMail(db: AppDb, purpose: Purpose, email: string) {
  if (!mailReady()) return 'unavailable';
  const challenge = issueChallenge(purpose);
  const verify = purpose === 'verify';
  const digest = verify ? sql`email_verification_token` : sql`password_reset_token`;
  const expires = verify ? sql`email_verification_expires_at` : sql`password_reset_expires_at`;
  // Atomic per-account cooldown, including requests handled by different workers.
  const {rows} = await db.execute<{id:string}>(sql`
    UPDATE users SET ${digest}=${challenge.digest}, ${expires}=now()+${challenge.ttlMinutes}::int*interval '1 minute'
    WHERE email=${email} AND status='active' AND deleted_at IS NULL AND password_hash IS NOT NULL
    AND role IN ('surveyor','respondent') AND NOT EXISTS (SELECT 1 FROM beta_seats s WHERE s.user_id=users.id)
    AND (${expires} IS NULL OR ${expires}<=now()+${challenge.ttlMinutes-1}::int*interval '1 minute')
    AND ${verify ? sql`NOT email_verified` : sql`true`} RETURNING id`);
  if (!rows.length) return 'unchanged';
  if (await deliverMemberMail(email,purpose,challenge)) return 'sent';
  // Never remove a newer request after a delayed delivery failure.
  await db.execute(sql`UPDATE users SET ${digest}=NULL,${expires}=NULL
    WHERE id=${rows[0].id} AND ${digest}=${challenge.digest}`);
  return 'unavailable';
}
