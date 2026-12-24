import { it, expect } from 'vitest';
import { screenFixtures } from './screen-fixtures';
import { calculateReversePairConsistency } from '../responses/quality-audit.service';
import { flatRating } from '../responses/flat-rating';
import { uncertainty } from '../responses/caution';
import { admittedGuessing, frequencyConflict, reviewRisk } from '../responses/review-risk';

// Challenge a hypothetical pass. This is a local routing test, not a provider benchmark.
it('routes contradictions and protects equally fast or uniform honest responses', () => {
  const fixtures = screenFixtures();
  expect(new Set(fixtures.map(({answers,opposite,seconds,count,text}) => JSON.stringify([answers,opposite,seconds,count,text]))).size).toBe(1200);
  const failures = [];
  let sent = 0;
  for (const row of fixtures) {
    const {answers, opposite, count, text} = row;
    const consistency = calculateReversePairConsistency([{a:answers[0],b:opposite,minRating:1,maxRating:5}]);
    const pattern = flatRating(answers.map((value,i) => ({id:String(i),min:1,max:5,value})));
    const conflict = frequencyConflict([
      {id:'a',number:1,type:'single_choice',config:null,title:'本月使用幾次？'},
      {id:'b',number:2,type:'text',config:null,title:'請說明上題的經驗'},
    ],[
      {questionId:'a',textAnswer:null,selectedOptionIds:['option']},
      {questionId:'b',textAnswer:text,selectedOptionIds:[]},
    ],[{id:'option',questionId:'a',label:count}],new Set(['b']));
    const reason = uncertainty({
      decision:'passed', confirmed:false, failedCheck:false,
      reverseConflict:(consistency??100)<60, patterned:pattern,
      textRisk:reviewRisk(text) ?? (admittedGuessing(text) ? 'admission' : conflict),
    });
    if (reason) sent++;
    if (!!reason !== (row.label==='invalid')) failures.push(row.kind);
  }
  expect([...new Set(failures)]).toEqual([]);
  expect(sent).toBe(600);
});
