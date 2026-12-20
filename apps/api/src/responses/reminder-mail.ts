import { createHash } from 'node:crypto';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import type { AppDb } from '../db';

const email = z.string().email();
const same = (a: string, b?: string) => a.toLowerCase() === b?.toLowerCase();

// Resend's sandbox domain can only send to its own account. If a test
// destination is configured, keep it as an allowlist even for verified domains.
export function canSendReminder(to: string) {
  const from = process.env.QW_REMINDER_FROM;
  const only = process.env.QW_REMINDER_TEST_TO;
  if (!process.env.QW_REMINDER_RESEND_KEY?.trim() || !email.safeParse(from).success ||
      !from || !email.safeParse(to).success) return false;
  if (from.toLowerCase().endsWith('@resend.dev') && (!same(from, 'onboarding@resend.dev') || !only)) return false;
  return !only || same(to, only);
}

export async function sendReminderMail(to: string, id: string, subject: string, text: string) {
  if (!canSendReminder(to)) return 403;
  const response = await fetch('https://api.resend.com/emails', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(10000),
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.QW_REMINDER_RESEND_KEY,
      'Idempotency-Key': 'draft-' + id },
    body: JSON.stringify({ from: process.env.QW_REMINDER_FROM, to: [to], subject, text }),
  });
  await response.body?.cancel().catch(() => undefined);
  return response.status;
}

// One explicit, short-lived operator request per allowlisted mailbox. The
// browser cannot supply a recipient, message, or trigger. No automatic retry.
export async function checkReminderMailbox(db: AppDb) {
  const to = process.env.QW_REMINDER_TEST_TO;
  if (!to || !canSendReminder(to)) return;
  const target = createHash('sha256').update(to.toLowerCase()).digest('hex');
  const { rows: [test] } = await db.execute<{ id: string }>(sql`UPDATE qw_clock.mail_checks SET attempted_at=now()
    WHERE target_hash=${target} AND attempted_at IS NULL AND requested_at>now()-interval '4 minutes' RETURNING id`);
  if (!test) return;
  const status = await sendReminderMail(to, test.id, '券問｜提醒寄件測試 ' + test.id.slice(0, 8),
    '這是券問預覽站的單次測試信，用來確認提醒能送到你的信箱。無需回覆。').catch(() => 0);
  await db.execute(sql`UPDATE qw_clock.mail_checks SET provider_status=${status} WHERE id=${test.id}`);
}
