import {test} from 'node:test';
import assert from 'node:assert/strict';
import {release, probes} from './render-watch.mjs';

function run(states, concurrent=false, waits=[]) {
  const posts=[];
  let live=false;
  const prior={id:'dep-old',status:'live'};
  const next={id:'dep-new',status:'live'};
  const api=async (url,body)=>{
    if (body) posts.push([url,body]);
    if (url.startsWith('/deploys?')) return (live ?
      [concurrent?{id:'dep-another',status:'live'}:next,{...prior,status:'deactivated'}]:[prior]
    ).map(deploy=>({deploy}));
    if(url==='/deploys/dep-new') live=true;
    return next;
  };
  const result=release({api,probe:async()=>states.shift()??'unknown',wait:async ms=>{ waits.push(ms); },log:()=>{}});
  return {posts,result};
}
test('health recovery does not cause a rollback',async()=>{
  const {posts,result}=run(['ok','bad','unknown','bad','ok']);
  await result;
  assert.equal(posts.length,1);
});
test('three confirmed errors request exactly one previous live revision',async()=>{
  const {posts,result}=run(['ok','bad','bad','bad']);
  await assert.rejects(result,/Rollback requested/);
  assert.deepEqual(posts,[['/deploys',{clearCache:'do_not_clear'}],['/rollback',{deployId:'dep-old'}]]);
});
test('no promotion without healthy baseline, no rollback on timeouts or another release',async()=>{
  for (const [states,n] of [[[],0],[['ok'],1],[['ok','bad','bad','bad'],1]]) {
    const {result,posts}=run(states,true);
    await assert.rejects(result);
    assert.equal(posts.length,n);
  }
});

test('a throttled health check never wakes the protected route', async () => {
  const calls=[];
  const limited=await probes(async url=>{
    calls.push(new URL(url).pathname);
    return new Response(null,{status:429, headers:{'retry-after':'90'}});
  });
  assert.deepEqual(calls,['/health']);
  assert.deepEqual(limited,{limited:true,hint:'90'});
  const waits=[];
  const {result,posts}=run([limited,limited,'ok',limited,'ok'],false,waits);
  await result;
  assert.deepEqual(waits,[90000,120000,10000,90000]);
  assert.equal(posts.length,1);
});

test('a long cooldown stops promotion and never triggers rollback',async()=>{
  for (const states of [[],['ok']]) {
    const n=states.length;
    const {result,posts}=run([...states,{limited:true,hint:'900'}]);
    await assert.rejects(result,/cooldown/);
    assert.equal(posts.length,n);
  }
});

test('readiness still requires a protected route returning 401', async () => {
  for (const status of [200,401,503]) {
    const state=await probes(async url=>url.endsWith('/health')
      ? Response.json({status:'ok'}) : new Response(null,{status}));
    assert.equal(state,status===401?'ok':status===503?'unknown':'bad');
  }
});
