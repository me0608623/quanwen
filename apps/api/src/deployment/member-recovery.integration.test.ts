import { PGlite } from '@electric-sql/pglite';
import { drizzle } from 'drizzle-orm/pglite';
import { sql } from 'drizzle-orm';
import type { Request, Response } from 'express';
import { it, expect, vi } from 'vitest';
import type { AppDb } from '../db';
import { memberRecovery } from './member-recovery';
import { challengeDigest } from './member-challenge';
import { issueMail } from './member-mail';

it('stores only scoped digests and rejects expired links without changing the account',async()=>{
  const pg=new PGlite();
  const db=drizzle(pg) as unknown as AppDb;
  const codes:string[]=[];
  vi.stubEnv('QW_MEMBER_MAIL_KEY','testing');
  vi.stubGlobal('fetch',vi.fn(async (_url:string,init:RequestInit)=>{
    codes.push(JSON.parse(String(init.body)).text.split('#')[1].slice(0,64));
    return Response.json({id:'sent'});
  }));
  try{
    await pg.exec(`
      CREATE TABLE beta_seats(user_id int);
      CREATE TABLE users(id int, email text, status text, role text, deleted_at timestamptz,
        email_verified boolean default false, password_hash text, email_verification_token text,
        email_verification_expires_at timestamptz, password_reset_token text, password_reset_expires_at timestamptz);
      INSERT INTO users(id,email,status,role,password_hash) VALUES (1,'test@example.com','active','respondent','unchanged');
    `);
    for (const kind of ['verify','reset'] as const) {
      expect(await issueMail(db,kind,'test@example.com')).toBe('sent');
      expect(await issueMail(db,kind,'test@example.com')).toBe('unchanged');
    }
    expect(codes).toHaveLength(2);
    const [verify,reset]=codes;
    const read=async()=> (await db.execute(sql`SELECT * FROM users`)).rows[0];
    const data=await read();
    expect(data.email_verification_token).toEqual(challengeDigest('verify',verify));
    expect(data.password_reset_token).toEqual(challengeDigest('reset',reset));
    await pg.exec("UPDATE users SET email_verification_expires_at=now(),password_reset_expires_at=now()-interval '1 second'");
    const recover=memberRecovery(db,sql`status='active'`);
    for (const [action,code] of [['verify',verify],['reset',reset]]){
      const status=vi.fn().mockReturnValue({json:vi.fn()});
      const req={body:{code,password:crypto.randomUUID()}} as Request;
      await recover('POST members/'+action,req,{status} as unknown as Response);
      expect(status).toHaveBeenCalledWith(400);
    }
    expect(await read()).toMatchObject({email_verified:false,password_hash:'unchanged'});
  }finally{
    vi.unstubAllGlobals();vi.unstubAllEnvs();await pg.close();
  }
},45000);
