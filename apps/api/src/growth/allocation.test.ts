import { it, expect } from 'vitest';
import { allocate, sources } from './allocation';

it('balances each twenty slots, excludes ineligible inventory and favours lesser seen cards',()=>{
  const now = Date.now();
  const cards = Array.from({length:30},(_,i)=>({id:String(i),category:'art',publishedAt:new Date(now-100000),
    expiresAt:new Date(now+60000),externalUrl:null}));
  const result = allocate([...cards,{...cards[0],id:'outside',externalUrl:'https://example.org'},
    {...cards[0],id:'full',completedCount:1,targetCount:1},
    {...cards[0],id:'expired',expiresAt:new Date(now)}], 'a',new Set(),new Map([['0',8]]),now);
  expect(result.size).toBe(30);
  const first = [...result.values()].slice(0,20);
  expect(sources.map(key=>first.filter(t=>t.source===key).length)).toEqual([10,4,3,2,1]);
  expect(['personal','random']).toContain(result.get('0')!.source);
});
