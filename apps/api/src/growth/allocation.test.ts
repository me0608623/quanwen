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

it('brings a fresh underexposed card into the first four across all rotations', () => {
  const now = Date.now();
  const cards = Array.from({length:30}, (_,i)=>({
    id:String(i), category:null, publishedAt:new Date(now - (i===29 ? 0 : 7*86400000)), externalUrl:null,
  }));
  for (let day=0; day<20; day++) {
    const picks = allocate(cards,'reader',new Set(),new Map(),now,day);
    expect(picks.get('29')?.order).toBeLessThan(4);
    expect(picks.size).toBe(30);
    expect([...picks.values()].map(r=>r.order)).toEqual(cards.map((_,i)=>i));
  }
});

it('keeps the urgent card in the first three and the fresh card in the first four across rotations for a B user', () => {
  const now = Date.parse('2027-01-15T00:00:00+08:00');
  const cards = Array.from({length:30}, (_,i)=>({
    id:String(i), category:null, publishedAt:new Date(now - (i===29 ? 0 : 7*86400000)), externalUrl:null,
    ...(i===28 ? {expiresAt: new Date(now + 86400000)} : {}),
  }));
  const views = new Map<string,number>();
  for (let day=0; day<20; day++) {
    const picks = allocate(cards,'00000000-0000-4000-8000-000000000001',new Set(),views,now,day);
    expect(picks.get('28')?.order).toBeLessThan(3);
    expect(picks.get('29')?.order).toBeLessThan(4);
    expect(picks.size).toBe(30);
    const orders = [...picks.values()].map(r=>r.order);
    expect(new Set(orders).size).toBe(30);
    const repeat = allocate(cards,'00000000-0000-4000-8000-000000000001',new Set(),views,now,day);
    expect([...repeat.keys()]).toEqual([...picks.keys()]);
    expect([...repeat.values()].map(r=>r.order)).toEqual(orders);
  }
});
