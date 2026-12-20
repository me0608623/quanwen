import { expect, it } from 'vitest';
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
