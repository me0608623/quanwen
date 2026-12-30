import {test} from 'node:test';
import assert from 'node:assert/strict';
import {release, probes} from './render-watch.mjs';

function run(states, concurrent=false, waits=[], modes=[]) {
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
  const result=release({api,probe:async cold=>{ modes.push(cold);return states.shift()??"unknown"; },wait:async ms=>{ waits.push(ms); },log:()=>{}});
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
  assert.deepEqual(waits,[90000,90000,10000,90000]);
  assert.equal(posts.length,1);
});
test('cold preflight probes continue only while throttled', async () => {
  const waits=[];
  const modes=[];
  const {result,posts}=run([{limited:true,hint:null},{limited:true,hint:null},{limited:true,hint:null},'ok','ok'],false,waits,modes);
  await result;
  assert.deepEqual(waits,[60000,75000,90000,10000]);
  assert.deepEqual(modes,[true,true,true,true,false]);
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

test('503 honors a nonempty server hint on either probe without replaying deployment', async () => {
  for (const stage of [1,2]) {
    let count = 0;
    const state = await probes(async () => {
      if (++count < stage) return Response.json({status:'ok'});
      return new Response(null,{status:503,headers:{'retry-after':'135'}});
    });
    assert.equal(count,stage);
    assert.deepEqual(state,{limited:true,hint:'135'});
    const waits=[];
    const {posts,result}=run(['ok',state,'ok'],false,waits);
    await result;
    assert.deepEqual(waits,[10000,135000]);
    assert.deepEqual(posts,[['/deploys',{clearCache:'do_not_clear'}]]);
  }
});

test('discarding the body cannot hide a throttled response or fabricate a hint', async () => {
  for (const [status,hint,expected] of [
    [503,'  ','unknown'],
    [503,'Fri, 19 Jan 2029 12:00:00 GMT',{limited:true,hint:'Fri, 19 Jan 2029 12:00:00 GMT'}],
    [429,null,{limited:true,hint:null}],
  ]) {
    const state=await probes(async()=>({
      status,headers:new Headers(hint ? {'retry-after':hint} : {}),
      body:{cancel:async()=>{throw Error('closed');}},
    }));
    assert.deepEqual(state,expected);
  }
});

test('transient gateway failures cannot cause rollback or satisfy readiness', async () => {
  for (const stage of [1, 2]) {
    for (const status of [408, 502, 504, 520, 524, 500]) {
      let calls = 0;
      const state = await probes(async () => {
        if (++calls < stage) return Response.json({status: 'ok'});
        return new Response(null, {status});
      });
      assert.equal(calls, stage);
      assert.equal(state, status === 500 ? 'bad' : 'unknown');
      const { posts, result } = run(['ok', state, state, state]);
      await assert.rejects(result, status === 500 ? /Rollback requested/ : /inconclusive/);
      assert.equal(posts.length, status === 500 ? 2 : 1);
    }
  }
});

test('a successful-looking wake page never opens the access probe', async () => {
  for (const type of ['text/html', 'application/jsonp']) {
    let calls = 0;
    const state = await probes(async () => {
      calls++;
      return new Response('{"status":"ok"}', {headers: {'content-type': type}});
    });
    assert.equal(state, 'unknown');
    assert.equal(calls, 1);
  }
});

test('cold preflight allows a long health request but keeps access and later probes short', async (t) => {
  const timeouts = [];
  t.mock.method(AbortSignal, 'timeout', ms => {
    timeouts.push(ms);
    return new AbortController().signal;
  });
  const request = async url => url.endsWith('/health')
    ? Response.json({status:'ok'}) : new Response(null, {status:401});
  assert.equal(await probes(request, true), 'ok');
  assert.equal(await probes(request, false), 'ok');
  assert.deepEqual(timeouts, [120000, 15000, 15000, 15000]);
});

test('only the first baseline check gets the cold-start window, including after an ambiguous result', async () => {
  const modes = [];
  const { posts, result } = run(['unknown','ok','ok'],false,[],modes);
  await result;
  assert.deepEqual(modes,[true,false,false]);
  assert.deepEqual(posts,[['/deploys',{clearCache:'do_not_clear'}]]);
});

test('recovers after five throttled probes without duplicate deploys',async()=>{
 const waits=[];
 const {posts,result}=run([...Array(5).fill({limited:true,hint:'60'}),'ok','ok'],false,waits);
 await result;
 assert.deepEqual(waits,[60000,75000,90000,90000,90000,10000]);
 assert.deepEqual(posts,[['/deploys',{clearCache:'do_not_clear'}]]);
});
test('persistent throttle stays bounded without promoting',async()=>{
 const {posts,result}=run(Array(8).fill({limited:true,hint:null}));
 await assert.rejects(result,/could not be verified/);
 assert.equal(posts.length,0);
});
