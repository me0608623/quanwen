import { expect, it } from 'vitest';
import { shuffleOptions } from '../surveys/shuffle';
import { straightLine } from './straight-line';

it('compares positions across different option IDs and comparable scales only', () => {
  const ids = ['a','b','c','d','e'];
  const options = new Map(ids.map(id => [id,[id+'0',id+'1']]));
  const questions = (type:string) => new Map(ids.map(id => [id,{id,type,config:{}}]));
  const answers = ids.map(id => ({ questionId:id,selectedOptionIds:[id+'1'] }));
  expect(straightLine(questions('single_choice'),answers,options)).toBe(true);
  expect(straightLine(questions('single_choice'),answers.slice(1),options)).toBe(false);
  answers[1].selectedOptionIds=['b0'];
  expect(straightLine(questions('single_choice'),answers,options)).toBe(false);
  expect(straightLine(questions('rating'),ids.map(questionId => ({questionId,ratingValue:3})),options)).toBe(true);
});
it('ignores unchecked rows and compares the set of checked matrix columns', () => {
  const check = (row:unknown) => straightLine(new Map([['x',{id:'x',type:'matrix',config:{}}]]),
    [{questionId:'x',textAnswer:JSON.stringify({a:{b:true,c:true},b:{b:true,c:true},c:{c:true,b:true},d:row})}], new Map());
  expect(check({c:true,b:true})).toBe(true);
  expect(check({c:false,b:false})).toBe(false);
  expect(check({c:false,b:true})).toBe(false);
});

it.each([
  ['none', 'all', 0],
  ['none', 'exceptLast', 0],
  ['all', 'exceptLast', 2],
] as const)('does not equate stored positions across %s and %s display orders', (first, second, chosen) => {
  const questions = Array.from({ length: 5 }, (_, i) => ({
    id: String(i), type: 'single_choice', config: { shuffleOption: i < 3 ? first : second },
  }));
  const options = new Map(questions.map(q => [q.id, ['a', 'b', 'c'].map(key => q.id + key)]));
  const answers = questions.map(q => ({ questionId: q.id, selectedOptionIds: [options.get(q.id)![chosen]] }));
  const positions = questions.map(q => {
    const list = options.get(q.id)!;
    return shuffleOptions(list, q.config.shuffleOption, '00000002').indexOf(list[chosen]);
  });
  expect(new Set(positions).size).toBe(2);
  expect(straightLine(new Map(questions.map(q => [q.id, q])), answers, options)).toBe(false);
});

it.each(['all', 'exceptLast'] as const)('keeps equal positions comparable under the same %s shuffle', mode => {
  const questions = new Map(['a', 'b', 'c', 'd', 'e'].map(id =>
    [id, { id, type: 'multiple_choice', config: { shuffleOption: mode } }]));
  const options = new Map([...questions.keys()].map(id => [id, [id + '0', id + '1', id + '2']]));
  const answers = [...options].map(([questionId, list]) => ({
    questionId, selectedOptionIds: shuffleOptions(list, mode, '00000002').slice(0, 2),
  }));
  expect(straightLine(questions, answers, options)).toBe(true);
});

it('treats two choices with the last fixed as unshuffled', () => {
  const questions = new Map(['a', 'b', 'c', 'd', 'e'].map((id, i) =>
    [id, { id, type: 'single_choice', config: i < 3 ? {} : { shuffleOption: 'exceptLast' } }]));
  const options = new Map([...questions.keys()].map(id => [id, [id + '0', id + '1']]));
  const answers = [...options].map(([questionId, list]) => ({ questionId, selectedOptionIds: [list[0]] }));
  expect(straightLine(questions, answers, options)).toBe(true);
});
