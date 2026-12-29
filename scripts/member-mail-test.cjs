// Test-only preload. Capture synthetic mail outside the tree, never call a provider.
const fs=require("node:fs");
const path=require("node:path");
const env=process.env;
if(env.NODE_ENV!=="test" || env.USE_PG_MEM!=="true" || env.QW_CLOSED_BETA!=="1" ||
   env.QW_TRUST_FIXTURES!=="0" || env.RENDER || env.QW_MEMBER_MAIL_KEY ||
   !env.QW_MAIL_TEST_DIR || (fs.statSync(env.QW_MAIL_TEST_DIR).mode&0o077))
  throw Error("Missing isolated test environment");
env.QW_MEMBER_MAIL_KEY="synthetic";
const original=globalThis.fetch;
globalThis.fetch=async function(input,init){
  if(input!=="https://api.resend.com/emails") return original(input,init);
  const {from,to,text}=JSON.parse(init.body);
  const link=text.match(/^https:\/\/quanwen\.tw\/auth\/(verify-email|reset-password)#([a-f0-9]{64})$/m);
  if(!link || from!=="券問 QuanWen <account@mail.quanwen.tw>" || to.length!==1 ||
    !/^[a-z0-9-]+@example\.com$/.test(to[0]) || init.redirect!=="error" ||
    init.headers.Authorization!=="Bearer synthetic" || !/^member-[0-9a-f]{64}$/.test(init.headers["Idempotency-Key"]))
    throw Error("Unexpected mail");
  fs.appendFileSync(path.join(env.QW_MAIL_TEST_DIR,to[0]+"."+link[1]),link[2]+"\n",{mode:0o600});
  return Response.json({id:"captured"});
};

// Provision a synthetic operator entirely inside the disposable PGlite database.
// The server build and production startup never import this test preload.
if (env.DATABASE_URL !== 'postgres://127.0.0.1:1/disabled') throw Error('Expected disabled external database');
const { randomBytes,randomUUID }=require('node:crypto');
const {createRequire}=require('node:module');
const local=createRequire(path.resolve('apps/api/dist/main.js'));
const setup=local('./deployment/closed-database');
const install=setup.closedTables;
setup.closedTables=async client=>{
 if(typeof client.exec!=='function'||typeof client.dumpDataDir!=='function')throw Error('PGlite required');
 await install(client);
 const email=randomUUID()+'@example.com',password=randomUUID(),seed=randomBytes(20);
 await client.query(`WITH staff AS (
 INSERT INTO users(email,password_hash,role,display_name,email_verified,role_selected_at,email_opt_out)
 VALUES($1,$2,'surveyor','隔離驗收',true,now(),true) RETURNING id),
 account AS (INSERT INTO wallets(user_id,cash_balance) SELECT id,0 FROM staff),
 profile AS (INSERT INTO respondent_profiles(user_id,is_onboarding_done) SELECT id,true FROM staff)
 INSERT INTO member_staff(user_id,scope,secret) SELECT id,'owner',$3 FROM staff`,
 [email,await local('bcryptjs').hash(password,12),seed]);
 fs.writeFileSync(path.join(env.QW_MAIL_TEST_DIR,'isolated-staff.json'),JSON.stringify({email,password,seed:seed.toString('hex')}),{mode:0o600});
};
