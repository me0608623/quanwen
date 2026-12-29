import assert from "node:assert/strict";
const root = "http://127.0.0.63:3461/api/v1/";
async function call(path, token, data, status) {
  const res = await fetch(root + path, {
    signal: AbortSignal.timeout(30000),
    method: data ? "POST" : "GET",
    headers: {
      "content-type": "application/json",
      ...(token ? { authorization: "Bearer " + token } : {}),
    },
    body: data && JSON.stringify(data),
  });
  const result = await res.json();
  if (!(status ? status.includes(res.status) : res.ok))
    throw Error(path + " " + res.status + " " + JSON.stringify(result.message));
  return result;
}
// Loopback PGlite only. No production credentials or persistent writes.
const stamp = crypto.randomUUID();
const account = { role:'surveyor',email:stamp+'@example.com',password:crypto.randomUUID() };
const register = { ...account,consent:true };
const create = data => call('members/register',null,data);
await call('beta/access',null,{guest:'respondent'},[401,403]);
await call('auth/register',null,register,[401,403]);
await call('members/register',null,{...register,role:'admin'},[400]);
await call('members/register',null,{...register,credit:10},[400]);
await call('members/register',null,{...register,consent:false},[400]);
await call('members/register',null,{...register,password:'短密碼'},[400]);
await call('members/register',null,{...register,password:'密'.repeat(25)},[400]);
await call('members/register',null,{...register,email:'user@closed.invalid'},[400]);
const publisher = await create(register);
await call('members/register',null,{...register,email:account.email.toUpperCase()},[409]);
await call('members/login',null,{...account,password:crypto.randomUUID()},[401]);
const owner = await call('members/login',null,account);
assert.equal(owner.id,publisher.id);
assert.equal((await call('auth/me',owner.token)).id,owner.id);
assert.equal((await call('wallet',owner.token)).cashBalance,0);
await call('beta/overview',owner.token,null,[403]);
await call('members/switch',owner.token,{role:'admin'},[400]);
await call('wallet/deposit',owner.token,{amount:10},[403]);
console.log('PASS enrollment, sign-in, 0 balance, legacy and privileged routes blocked');
const data = {
  title:'會員流程調查',type:'standard',rewardPoints:0,targetCount:10,aiReviewEnabled:false,
  questions:[{type:'text',title:'哪個操作最容易理解？',isRequired:true}],
};
await call('surveys',owner.token,{...data,rewardPoints:30},[403]);
const draft = await call('surveys',owner.token,data);
const path = 'surveys/'+draft.id;
await call(path+'/publish',owner.token,{ editorRevision:draft.updatedAt });
const task = 'tasks/'+draft.id;
const switchTo = (user,role) => call('members/switch',user.token,{role});
const switched = await switchTo(owner,'respondent');
await call('members/session',owner.token,null,[401]);
await call(task,switched.token,null,[403,404]);
await call(task+'/submit',switched.token,{answers:[]},[400,403,404]);
const other = await create({...register,email:'second-'+account.email});
assert.equal((await call('surveys',other.token)).length,0);
await call(path,other.token,null,[403,404]);
const reader = await switchTo(other,'respondent');
assert.equal((await call('wallet',reader.token)).cashBalance,0);
await call('tasks',reader.token);
const form = await call(task,reader.token);
const dto = {startToken:form.startToken,answers:[{questionId:form.questions[0].id,textAnswer:'登入後可以清楚看見填答歷程，導覽相當明確。'}]};
await call(task+'/submit',reader.token,dto);
await call(task+'/submit',reader.token,dto,[400,409,403]);
const back = await switchTo(switched,'surveyor');
await call('members/session',owner.token,null,[401]);
await call(path+'/stats',back.token);
await call(path+'/close',back.token,{});
console.log('PASS publish, role rotation, self-fill blocked, independent submission, duplicate rejected, statistics');

if (process.env.QW_MAIL_TEST_DIR) {
  const fs=await import('node:fs/promises');
  const inbox=process.env.QW_MAIL_TEST_DIR+'/';
  const email='account-'+stamp+'@example.com';
  const credentials={...account,email};
  const {id,token}=await create({...credentials,consent:true});
  async function read(kind) {
    for(let i=0;i<50;i++){
      const codes=await fs.readFile(inbox+email+'.'+kind,'utf8').catch(()=>'');
      if(codes){
        assert.ok(/^[a-f0-9]{64}\n$/.test(codes),'expected exactly one message');
        return codes.trim();
      }
      await new Promise(done=>setTimeout(done,100));
    }
    throw Error('No captured '+kind);
  }
  const self=()=>call('members/account',token);
  const first=await self();
  assert.equal(first.verified,false);
  assert.equal(first.email,email);
  assert.equal(first.mailReady,true);
  assert.deepEqual(Object.keys(first).sort(),['ageRange','displayName','email','gender','id','mailReady','occupation','region','role','verified']);
  const code=await read('verify-email');
  await call('members/resend',token,{id},[429]);
  await call('members/verify',null,{code,password:crypto.randomUUID()},[401]);
  await call('members/reset',null,{code,password:crypto.randomUUID()},[400]);
  const verify=()=>call('members/verify',null,{code,password:account.password});
  assert.deepEqual(await verify(),{ok:true});
  await call('members/verify',null,{code,password:account.password},[400]);
  assert.equal((await self()).verified,true);
  const details={displayName:'手作紙',ageRange:'25_34',occupation:'retired',region:'台北市',gender:null};
  await call('members/account',null,{id,details},[401]);
  await call('members/account',token,{id:publisher.id,details},[400]);
  await call('members/account',token,{id,details:{...details,role:'admin'}},[400]);
  assert.deepEqual(await call('members/account',token,{id,details}),{ok:true});
  assert.deepEqual(await self(),{...first,verified:true,...details});
  details.region=null;
  await call('members/account',token,{id,details});
  assert.equal((await self()).region,null);
  const forgot=addr=>call('members/forgot',null,{email:addr},[202]);
  const unknown='missing-'+email;
  assert.deepEqual(await forgot(unknown),await forgot(email));
  const reset=await read('reset-password');
  await forgot(email);
  await call('members/reset',null,{code:reset,password:account.password},[409]);
  const password=crypto.randomUUID();
  const resetOnce=async()=> {
    const result=await fetch(root+'members/reset',{method:'POST',headers:{'content-type':'application/json'},
      body:JSON.stringify({code:reset,password})});
    return result.status;
  };
  assert.deepEqual((await Promise.all([resetOnce(),resetOnce()])).sort(),[200,400]);
  await call('members/session',token,null,[401]);
  await call('members/account',token,{id,details},[401]);
  await call('members/login',null,credentials,[401]);
  const fresh=await call('members/login',null,{...credentials,password});
  assert.equal(fresh.id,id);
  assert.equal((await call('members/account',fresh.token)).displayName,details.displayName);
  await read('reset-password');
  assert.equal((await fs.readdir(inbox)).some(name=>name.startsWith(unknown)),false);
  console.log('PASS verification, account ownership, profile, mail cooldown, one-time reset race, session revocation');
}
