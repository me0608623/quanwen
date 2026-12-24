import { expect, it } from 'vitest';
import { questionSummary } from '../responses/question-summary';
import { priceSensitivity } from '../responses/price-sensitivity';

// Complement the 17 original types in statistics-golden.integration.test.ts.
// Expectations use hand-counted synthetic rows, never the production aggregator.
const answer = (textAnswer: string | null = null, selectedOptionIds: string[] | null = null,
  ratingValue: number | null = null) => ({ textAnswer, selectedOptionIds, ratingValue });
const options = ['a','b','c'].map((id, sortOrder) => ({id, sortOrder, label: id}));
const question = (type: string, variant: string) => ({ title: '偏好', type, config: {variant} });

it.each(['cascade', 'image_multi', 'carry'])('counts %s per valid respondent, not per selection', variant => {
  const single = variant === 'cascade';
  const q = question(single ? 'single_choice' : 'multiple_choice', variant);
  const values = [['a'], ['b','c'], ['a','b'], ['unknown'], []];
  const stats = questionSummary(q, values.map(ids => answer(null, ids)), options);
  expect(stats.totalAnswers).toBe(single ? 1 : 3);
  expect(stats.optionCounts?.map(o => o.count)).toEqual(single ? [1,0,0] : [2,2,1]);
});

it('keeps zero allocations and excludes incorrect totals', () => {
  const q = {title:'偏好', type:'text', config:{variant:'allocation',items:['甲','乙'],total:100}};
  const stats = questionSummary(q, ['[0,100]','[80,20]','[50,51]',''].map(t => answer(t)), []);
  expect(stats).toMatchObject({totalAnswers:2,metrics:[{mean:40,min:0},{mean:60,max:100}]});
});

it('uses only strictly ordered prices for intersections, never private values', () => {
  const q = question('text','price');
  const samples = ['[10,20,30,40]','[10,20,30,40]','[10,20,30,40]','[20,20,20,20]','[0,4,1,5]'];
  const rows = samples.map(t => answer(t));
  expect(questionSummary(q, rows, [])).toMatchObject({totalAnswers:4,
    priceSensitivity:{count:3, lower:20, upper:30, optimal:25, indifference:25}});
  expect(questionSummary({...q, title:'電子郵件'}, rows, []).priceSensitivity).toBeUndefined();
  expect(priceSensitivity([[0,1,2,3],[2,2,3,4],[],[-1,2,3,4]])).toEqual({count:1});
});

it('counts semantic endpoints, never includes attachment data in the summary', () => {
  const ratings = [0,1,4,7,8].map(n => answer(null,null,n));
  const q = {title:'風格',type:'rating',config:{variant:'semantic',maxRating:7}};
  expect(questionSummary(q,ratings,[])).toMatchObject({totalAnswers:3,averageRating:4});
  const uploads = [answer('file-placeholder'),answer(),answer('  ')];
  expect(questionSummary(question('text','attachment'),uploads,[])).toEqual({variant:'attachment',totalAnswers:1});
});

it('uses complete unique orders only, with rank 1 worth three points', () => {
  const rows = ['abc','bca','bac','aab','ab','abx'].map(order => answer(null,[...order]));
  const result = questionSummary(question('multiple_choice','ranking'), rows, options);
  expect(result.totalAnswers).toBe(3);
  expect(result.optionCounts?.map(o => [o.count,o.meanRank,o.points])).toEqual([[1,2,6],[2,4/3,8],[0,8/3,4]]);
});

it('partitions all valid NPS ratings including 0 into three groups', () => {
  const rows = [0,6,7,8,9,10,9,11].map(n => answer(null,null,n));
  expect(questionSummary(question('rating','nps'), rows, [])).toMatchObject({
    totalAnswers:7,npsScore:14,npsGroups:{promoters:3,passives:2,detractors:2}
  });
});

it('interpolates a sign change and returns the midpoint of tied crossings', () => {
  // Cheap minus expensive has signs +1 at 20 and -1 at 30.
  // Too cheap minus too expensive is zero throughout the knots 18,20,30.
  expect(priceSensitivity([[10,20,30,40],[12,14,16,18],[50,55,60,65]])).toEqual({
    count:3,lower:18,upper:30,optimal:24,indifference:25
  });
});
