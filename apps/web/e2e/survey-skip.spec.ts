import { test, expect, Page } from '@playwright/test';
import { login } from './helpers/auth';
async function submit(page: Page, n: number) {
  const post = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().endsWith('/submit'),
    { timeout: 14000 },
  );
  await page.getByRole('button', { name: '送出填答' }).click();
  const r = await post;
  expect(r.ok()).toBeTruthy();
  expect(r.request().postDataJSON().answers).toHaveLength(n);
  await expect(page.getByText(/填答已記錄|填答已送出|感謝您的填答/).first()).toBeVisible();
  await page.reload();
  await expect(page.getByRole('heading', { name: '您已填過此問卷' })).toBeVisible();
}
test('跳至結尾只提交可見答案，重整後顯示已填答', async ({ page }) => {
  await login(page, 'aa');
  await page.goto('/tasks/33333333-3333-4333-8333-333333333306');
  const regular = page.getByText('每月 1-3 次', { exact: true }).first();
  const end = page.getByText('沒有網購過', { exact: true }).first();
  await regular.click();
  const field = page.locator('textarea').last();
  await field.fill('temporary');
  await end.click();
  await expect(field).toBeHidden();
  await expect(page.getByRole('button', { name: /^第 2 題/ })).toHaveCount(0);
  await regular.click();
  await expect(page.getByRole('button', { name: /^第 2 題/ })).toBeVisible();
  await expect(field).toBeVisible();
  await end.click();
  await expect(field).toBeHidden();
  await submit(page, 1);
});
test('自建問卷發布後保留選項跳題規則，改選後可填完送出', async ({ page, browser }) => {
  await login(page, 'bb');
  await page.goto('/dashboard/surveys/new');
  await page.getByPlaceholder('輸入問卷標題').fill('消費習慣測試 ' + Date.now());
  const titles = page.getByPlaceholder('題目文字');
  await titles.first().fill('有購買經驗嗎？');
  await page.getByPlaceholder('選項 1').first().fill('有買過');
  await page.getByPlaceholder('選項 2').first().fill('從未購買');
  await page
    .getByRole('button', { name: /新增題目/ })
    .first()
    .click();
  await page.locator('select[aria-label$="題類型"]').nth(1).selectOption('text');
  await titles.nth(1).fill('您最喜歡哪一項商品？');
  await page.getByRole('button', { name: '邏輯', exact: true }).first().click();
  await page
    .getByRole('button', { name: /新增跳題規則/ })
    .first()
    .click();
  await page.getByLabel('跳題條件:選項').selectOption({ label: '從未購買' });
  await page.getByLabel('跳題目標:題目').selectOption('__end__');
  await page.getByRole('button', { name: /儲存草稿/ }).click();
  await page.waitForURL(/\/dashboard\/surveys\/(?!new)[^/]+$/, { timeout: 12000 });
  const id = page.url().split('/').pop();
  await page.getByRole('button', { name: /發布/ }).first().click();
  await page
    .getByRole('button', { name: /確認發布|儲存並發布/ })
    .last()
    .click();
  await expect(page.getByText('確認發布問卷')).toBeHidden();
  const p = await browser.newPage();
  await login(p, 'aa');
  await p.goto('/tasks/' + id);
  await p.getByText('有買過', { exact: true }).first().click();
  const field = p.locator('textarea').last();
  await field.fill('咖啡');
  await p.getByText('從未購買', { exact: true }).first().click();
  await expect(field).toBeHidden();
  await p.getByText('有買過', { exact: true }).first().click();
  await field.fill('拿鐵咖啡');
  await submit(p, 2);
  await p.close();
});
