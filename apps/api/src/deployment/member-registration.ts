import { sql } from 'drizzle-orm';
import type { DbExecutor } from '../db';
import { type Identity, memberColumns as columns } from './member-security';

export async function insertMember(
  tx: DbExecutor,
  email: string,
  role: Identity['role'],
  digest: string | null,
  verified = false,
) {
  const member = (
    await tx.execute<Identity>(sql`
      INSERT INTO users(email,password_hash,role,display_name,email_verified,role_selected_at,email_opt_out)
      VALUES(${email},${digest},${role},'券問會員',${verified},now(),true)
      ON CONFLICT(email) DO NOTHING RETURNING ${columns}`)
  ).rows[0];
  if (!member) return;
  await tx.execute(
    sql`INSERT INTO respondent_profiles(user_id,is_onboarding_done) VALUES(${member.id},true)`,
  );
  await tx.execute(
    sql`INSERT INTO surveyor_profiles(user_id,is_onboarding_done,is_verified) VALUES(${member.id},true,false)`,
  );
  await tx.execute(sql`INSERT INTO wallets(user_id,cash_balance) VALUES(${member.id},0)`);
  return member;
}
