import { afterEach, expect, it, vi } from 'vitest';
import { deliverMemberMail, mailReady, issueMail } from './member-mail';
import { issueChallenge } from './member-challenge';
import type { AppDb } from '../db';

afterEach(()=>{ vi.unstubAllGlobals(); vi.unstubAllEnvs(); });
it('fails closed without a dedicated key, regardless of other integrations',async()=>{
  vi.stubEnv('QW_MEMBER_MAIL_KEY',' ');
  vi.stubEnv('RESEND_API_KEY','other');
  const request=vi.fn();
  vi.stubGlobal('fetch',request);
  expect(mailReady()).toBe(false);
  expect(await issueMail({} as AppDb,'verify','test@example.com')).toBe('unavailable');
  expect(request).not.toHaveBeenCalled();
});
it.each(['verify','reset'] as const)('binds %s to a fixed recipient, host and fragment without following redirects',async purpose=>{
  vi.stubEnv('QW_MEMBER_MAIL_KEY','synthetic');
  const challenge=issueChallenge(purpose);
  const request=vi.fn(async (_url:string,_init:RequestInit)=>Response.json({id:'accepted'}));
  vi.stubGlobal('fetch',request);
  expect(await deliverMemberMail('test@example.com',purpose,challenge)).toBe(true);
  const [url,init]=request.mock.calls[0];
  expect(url).toBe('https://api.resend.com/emails');
  expect(init.redirect).toBe('error');
  const message=JSON.parse(String(init.body));
  expect(message.to).toEqual(['test@example.com']);
  const path=purpose==='verify'?'verify-email':'reset-password';
  expect(message.text).toContain('https://quanwen.tw/auth/'+path+'#'+challenge.code);
  expect(message.text).toContain(challenge.ttlMinutes+' 分鐘');
  expect(message.text).not.toContain(challenge.digest);
  expect(message.subject).not.toContain(challenge.code);
});
it('cleans up unsuccessful deliveries and never retries a send automatically',async()=>{
  vi.stubEnv('QW_MEMBER_MAIL_KEY','synthetic');
  const request=vi.fn(async ()=>new Response(null,{status:429}));
  vi.stubGlobal('fetch',request);
  const execute=vi.fn(async ()=>({rows:[{id:'user'}]}));
  expect(await issueMail({execute} as unknown as AppDb,'verify','test@example.com')).toBe('unavailable');
  expect(request).toHaveBeenCalledOnce();
  expect(execute).toHaveBeenCalledTimes(2);
});
