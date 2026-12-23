import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers/auth';

test.use({ viewport: { width: 390, height: 844 } });

async function expectNoPageOverflow(page: Page) {
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
  expect(overflow).toBeLessThanOrEqual(0);
}

test('手機版管理員成本表格只在表格內捲動，篩選器有名稱', async ({ page }) => {
  await login(page, 'admin');
  await page.route('**/admin/ai-usage?*', (route) => route.fulfill({ json: {
    days: 30,
    totals: { calls: 1, promptTokens: 20, completionTokens: 5, totalTokens: 25,
      errors: 0, cacheHits: 0, estCostUsd: 0.01, estCostTwd: 0.32 },
    byModel: [{ model: 'demo-model', calls: 1, totalTokens: 25, estCostUsd: 0.01 }],
    byPromptKey: [{ promptKey: 'survey-analysis', calls: 1, totalTokens: 25, avgLatencyMs: 30, errorRate: 0 }],
    daily: [],
  } }));
  await page.goto('/admin/ai-usage');
  await page.getByRole('button', { name: '用量與成本' }).click();
  await expect(page.getByText('survey-analysis')).toBeVisible();
  await expectNoPageOverflow(page);
  await page.goto('/admin/surveys');
  await expect(page.getByRole('combobox', { name: '問卷審核狀態' })).toBeVisible();
  await page.goto('/admin/transactions');
  for (const name of ['交易類型', '交易狀態']) {
    await expect(page.getByRole('combobox', { name })).toBeVisible();
  }
});

test('手機版統計頁長題名不撐寬頁面，展示問卷可讀取報告', async ({ page }) => {
  await login(page, 'surveyor');
  const id = '33333333-3333-4333-8333-333333333306';
  const report = page.waitForResponse((res) =>
    res.request().method() === 'GET' && res.url().includes('/ai/analyze-responses/saved?') &&
    new URL(res.url()).searchParams.get('surveyId') === id,
  );
  await page.goto(`/dashboard/surveys/${id}/stats`);
  expect((await report).status()).toBe(200);
  await expect(page.getByRole('heading', { name: /迴歸分析/ }).first()).toBeVisible();
  await expectNoPageOverflow(page);
});
