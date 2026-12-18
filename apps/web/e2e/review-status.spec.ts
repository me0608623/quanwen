import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';

test('長文字送人工複核時不顯示作弊警告', async ({ page }) => {
  await login(page, 'aa');
  await page.goto('/tasks/33333333-3333-4333-8333-333333333302');
  await page.getByText('1–2 次', { exact: true }).click();
  await page.locator('textarea').last().pressSequentially('我喜歡每天早上喝一杯淺焙咖啡，最重視風味和新鮮度。', { delay: 130 });
  const submitted = page.waitForResponse(r => r.request().method() === 'POST' && r.url().endsWith('/submit'));
  await page.getByRole('button', { name: '送出填答' }).click();
  const response = await submitted;
  expect(response.status()).toBe(201);
  const result = await response.json();
  expect(result.flagged).toBe(true);
  expect(result.message).toContain('人工複核');
  await expect(page.getByText(result.message, { exact: true })).toBeVisible();
  await expect(page.getByText(/偵測到填答異常/)).toHaveCount(0);
});
