import { expect, it } from 'vitest';
import { groupTasks } from './group-tasks';

const brand = { isBrandSurvey: true, couponTitle: '咖啡券', category: 'consumer' };

it('counts each available survey on just one tab and limits category counts to regular tasks', () => {
  const normal = { category: 'consumer' };
  const legacy = { isBrandSurvey: true, couponTitle: null };
  const { regular, brandSurveys, catCounts } = groupTasks([brand, normal, legacy]);
  expect(regular).toEqual([normal, legacy]);
  expect(brandSurveys).toEqual([brand]);
  expect(catCounts).toEqual({ consumer: 1, uncategorized: 1 });
});

it('keeps the brand tab populated when there are no regular tasks', () => {
  expect(groupTasks([brand])).toEqual({ regular: [], brandSurveys: [brand], catCounts: {} });
});
