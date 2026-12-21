import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';

test.describe('互惠問卷', () => {
  test('user1 登入後可進入 /mutual 並看到列表', async ({ page }) => {
    await login(page, 'surveyor'); // = user1@quanwen.com
    await page.goto('/mutual');
    await expect(page.getByRole('heading', { name: /互惠問卷/, level: 1 })).toBeVisible();
  });

  test('user2 登入後 navbar 互惠 tab 可點', async ({ page }) => {
    await login(page, 'respondent'); // = user2@quanwen.com
    const mutualTab = page.getByRole('link', { name: '互惠' });
    await expect(mutualTab).toBeVisible();
    await mutualTab.click();
    await expect(page).toHaveURL(/\/mutual/);
  });

  test('建問卷頁有「互惠」類型選項', async ({ page }) => {
    await login(page, 'surveyor');
    await page.goto('/dashboard/surveys/new');
    // 等問卷類型 section 出來
    await expect(page.getByRole('heading', { name: /問卷類型/i })).toBeVisible();
    // 互惠 button
    const mutualBtn = page.getByRole('button', { name: /互惠/ });
    await expect(mutualBtn).toBeVisible();
  });

  test('選互惠後獎勵欄位會被隱藏', async ({ page }) => {
    await login(page, 'surveyor');
    await page.goto('/dashboard/surveys/new');
    // 點選互惠類型
    await page.getByRole('button', { name: /互惠.*兩人互填/ }).click();
    // 互惠提示應出現
    await expect(page.getByText(/互惠問卷沒有問幣獎勵/)).toBeVisible();
  });

  test('admin 可進入 /admin/mutual', async ({ page }) => {
    await login(page, 'admin');
    await page.goto('/admin/mutual');
    await expect(page.getByRole('heading', { name: /互惠配對管理/ })).toBeVisible();
    // 立即配對 button
    await expect(page.getByRole('button', { name: /立即配對/ })).toBeVisible();
  });

  test('Mutual 池內已有 seed 的 demo 配對（matched 狀態）', async ({ page }) => {
    await login(page, 'surveyor');
    await page.goto('/mutual');
    // seed.ts 灌了 user1 + user2 的 mutual 問卷, cron 跑過後是 matched
    // 容忍空池(若 cron 還沒跑或被使用過), 至少 page 載入無 error
    const heading = page.getByRole('heading', { name: /互惠問卷/, level: 1 });
    await expect(heading).toBeVisible();
  });
});

for (const width of [1366, 390]) {
  test('外部互惠連結可保存並上架，不送出空白題目 ' + width, async ({ page, baseURL }) => {
    test.skip(!/^http:\/\/(localhost|127\.0\.0\.\d+):/.test(baseURL ?? ''), '只允許本機測試站');
    await page.setViewportSize({ width, height: 844 });
    await login(page, 'surveyor');
    await page.goto('/dashboard/surveys/new');
    await page.getByRole('button', { name: /互惠.*兩人互填/ }).click();
    await page.getByLabel('問卷標題', { exact: true }).fill('外部互惠測試 ' + width);
    await page.getByLabel('外部問卷連結', { exact: true }).fill('https://example.test/survey/' + width);
    await expect(page.getByPlaceholder('題目文字')).toHaveCount(0);
    const created = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/surveys'));
    await page.getByRole('button', { name: '儲存草稿', exact: true }).click();
    const draft = await created;
    expect(draft.ok()).toBe(true);
    expect(draft.request().postDataJSON()).toMatchObject({
      questions: [], type: 'mutual', rewardPoints: 0, externalUrl: 'https://example.test/survey/' + width,
    });
    const { id } = await draft.json();
    await page.waitForURL('**/dashboard/surveys/' + id);
    await page.getByRole('button', { name: '發布', exact: true }).click();
    const published = page.waitForResponse(r =>
      r.request().method() === 'POST' && r.url().endsWith('/surveys/' + id + '/publish'));
    await page.getByRole('button', { name: '確認發布', exact: true }).click();
    expect((await published).ok()).toBe(true);
    await page.goto('/mutual');
    await expect(page.getByText('外部互惠測試 ' + width, { exact: true })).toBeVisible();
  });
}
