import { describe, expect, it } from 'vitest';

import { Pauses } from './pauses';

const synthetic = (count: number): string[] =>
  Array.from({ length: count }, (_, index) => `key-${index}`);

const clock = (start = 0): { now: () => number; tick: (ms: number) => void } => {
  let at = start;
  return { now: () => at, tick: (ms) => (at += ms) };
};

describe('Pauses', () => {
  it('remembers a revision once and suppresses groups under five', () => {
    const p = new Pauses(), keys = synthetic(5);
    const time = clock();
    for (const k of keys) p.remember(k,'a',time.now());
    time.tick(899999);
    expect(p.top(keys,['a'],time.now())).toEqual([]);
    time.tick(1);
    p.remember(keys[0],'b',time.now());
    const four = keys.slice(0,4);
    expect(p.top([...four,...four],['a'],time.now())).toEqual([]);
    expect(p.top(keys,['b'],time.now())).toEqual([]);
    expect(p.top([...keys,...keys],['a'],time.now())).toEqual([{question:'a',count:5}]);
    expect(p.top(keys,['a'],7200000)).toEqual([]);
  });
  it('evicts oldest and only shows the top three in allowed order for ties', () => {
    const p = new Pauses(20), keys = synthetic(21);
    keys.forEach((k,i)=>p.remember(k,String(Math.floor(i/5)),i));
    expect(p.top(keys,['0','3','2','1'],1000000)).toEqual(
      ['3','2','1'].map(question=>({question,count:5})));
    expect(p.top(keys,['0'],1000000)).toEqual([]);
  });
});
