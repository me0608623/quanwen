import { expect, test } from '@playwright/test';
import { login } from './helpers/auth';

test.beforeEach(({ baseURL }) => {
  test.skip(baseURL !== 'http://127.0.0.63:3460' || process.env.QW_TRUST_FIXTURES !== '1', '只允許隔離資料');
});

test('兩個獨立工作階段，電腦斷線後重連、手機續答交卷、電腦重開查收', async ({ browser, baseURL }) => {
  const task = '/tasks/33333333-3333-4333-8333-333333333303';
  const desktop = await browser.newContext({ baseURL, viewport: { width: 1366, height: 900 } });
  const mobile = await browser.newContext({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    const first = await desktop.newPage();
    await login(first, 'continuation');
    await first.goto(task);
    await expect(first.getByText(/作答後自動儲存/)).toBeVisible();
    await desktop.setOffline(true);
    await first.getByText('記錄運動', { exact: true }).click();
    await expect(first.getByText(/尚未同步至雲端/)).toBeVisible();
    await desktop.setOffline(false);
    await expect(first.getByText(/草稿已同步至雲端/)).toBeVisible();
    await first.close();

    const phone = await mobile.newPage();
    await login(phone, 'continuation');
    await phone.goto(task);
    await phone.getByRole('button', { name: '繼續填答', exact: true }).tap();
    await expect(phone.getByRole('radio', { name: '記錄運動' })).toBeChecked();
    const submit = phone.waitForResponse(
      (r) => r.request().method() === 'POST' && r.url().endsWith('/submit'),
    );
    await phone.getByRole('button', { name: '送出填答' }).tap();
    expect((await submit).status()).toBe(201);
    await expect(phone.getByRole('heading', { name: /填答已記錄|填答已送出/ })).toBeVisible();
    const again = await desktop.newPage();
    await again.goto(task);
    await expect(again.getByRole('heading', { name: '您已填過此問卷' })).toBeVisible();
    await expect(again.getByRole('button', { name: '送出填答' })).toHaveCount(0);
  } finally {
    await desktop.close();
    await mobile.close();
  }
});

test('發卷者遺失暫停回應後只讀確認，手機尺寸重新上架並查閱歷程', async ({ page }) => {
  await login(page, 'surveyor');
  await page.goto('/dashboard/surveys/33333333-3333-4333-8333-333333333302/stats');
  let pauses = 0;
  await page.route('**/api/v1/surveys/*/pause', async (route) => {
    pauses++;
    const result = await route.fetch();
    expect(result.ok()).toBeTruthy();
    await route.abort('failed');
  });
  await page.getByRole('button', { name: '下架/暫停' }).click();
  await page.getByRole('button', { name: '確認下架' }).click();
  const resume = page.getByRole('button', { name: '重新上架' });
  await expect(resume).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await resume.click();
  await expect(page.getByRole('button', { name: '下架/暫停' })).toBeVisible();
  await page.getByText('問卷狀態紀錄', { exact: true }).click();
  await expect(page.getByText('收答中 → 已暫停', { exact: true })).toHaveCount(1);
  await expect(page.getByText('已暫停 → 收答中', { exact: true })).toHaveCount(1);
  expect(pauses).toBe(1);
});
