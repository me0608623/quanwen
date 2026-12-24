import {test} from 'node:test';
import assert from 'node:assert/strict';
import {release} from './render-watch.mjs';

function run(states, concurrent=false) {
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
  const result=release({api,probe:async()=>states.shift()??'unknown',wait:async()=>{},log:()=>{}});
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
