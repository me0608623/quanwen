import { createHash } from 'node:crypto';
import type { Request, Response } from 'express';
import { compare, hash } from 'bcryptjs';
import { sql, type SQL } from 'drizzle-orm';
import type { AppDb } from '../db';
import { memberEmail } from '../common/member-email';
import { challengeDigest, validPassphrase } from './member-challenge';
import { issueMail, mailReady } from './member-mail';

export function memberRecovery(db:AppDb, active:SQL) {
  let windowEnd=0, total=0, pending=0;
  const count=new Map<string,number>();
  function permit(subject:string, limit:number) {
    if (Date.now() >= windowEnd) { count.clear(); total=0; windowEnd=Date.now()+60000; }
    const id=createHash('sha256').update(subject).digest('hex');
    const n=count.get(id) ?? 0;
    if (n>=limit || total>=80 || pending>=4) return false;
    total++; count.set(id,n+1); return true;
  }
  return async function recover(key:string, req:Request, res:Response) {
    const body=req.body;
    const reject=(status=400)=>res.status(status).json({message:'請確認連結與輸入內容，或重新申請。'});
    if (!body || typeof body!=='object' || Array.isArray(body)) return reject();
    if (key==='POST members/forgot') {
      const email=memberEmail(body.email);
      if (!email || Object.keys(body).length!==1) return reject();
      if (!mailReady()) return reject(503);
      if (!permit(email,3)) return reject(429);
      // Identical response, independent of existence, provider latency and cooldown.
      res.status(202).json({ok:true});
      void issueMail(db,'reset',email).then(result=>{
        if(result==='unavailable') console.warn('Member recovery delivery unavailable');
      }).catch(()=>console.warn('Member recovery delivery unavailable'));
      return;
    }
    const reset=key==='POST members/reset';
    const digest=challengeDigest(reset?'reset':'verify',body.code);
    if (!digest || !validPassphrase(body.password) || Object.keys(body).length!==2) return reject();
    if (!permit(digest,6)) return reject(429);
    pending++;
    try {
      const condition=reset
        ? sql`password_reset_token=${digest} AND password_reset_expires_at>now()`
        : sql`email_verification_token=${digest} AND email_verification_expires_at>now() AND NOT email_verified`;
      const user=(await db.execute<{id:string;current_hash:string}>(sql`
        SELECT id,password_hash AS current_hash FROM users WHERE ${active} AND ${condition} LIMIT 1`)).rows[0];
      if (!user) return reject();
      // Bind verification to both mailbox control and knowledge of the registered passphrase.
      const same=await compare(body.password,user.current_hash);
      if (!reset && !same) return reject(401);
      if (reset && same) return reject(409);
      const change=reset ? sql`password_hash=${await hash(body.password,12)},role_selected_at=clock_timestamp(),` : sql``;
      // Compare and consume atomically. Password changes also invalidate every pre-reset JWT.
      const updated=await db.execute(sql`
        UPDATE users SET ${change} email_verified=true, updated_at=now(),
          email_verification_token=NULL,email_verification_expires_at=NULL,
          password_reset_token=NULL,password_reset_expires_at=NULL
        WHERE id=${user.id} AND password_hash=${user.current_hash} AND ${active} AND ${condition} RETURNING id`);
      return updated.rows.length ? res.json({ok:true}) : reject();
    } finally { pending--; }
  };
}
