import { expect, test } from '@playwright/test';
import { login } from './helpers/auth';

/**
 * Phase U: 截 Phase Q (商城) + N (矩陣題 demo) + R (export buttons) 的瀏覽器畫面
 */
test.describe('Phase Q/N/R browser screenshots', () => {
  test('Q: shop catalog (aa 受試者，500 pts)', async ({ page }) => {
    await login(page, 'aa');
    await page.goto('/shop');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/u-shop-catalog.png', fullPage: true });
  });

  test('Q: mobile search fits the embedded and standalone shops', async ({ page }) => {
    await login(page, 'aa');
    for (const width of [320, 390]) {
      await page.setViewportSize({ width, height: 844 });
      for (const route of ['/dashboard/shop', '/shop']) {
        await page.goto(route);
        const search = page.getByRole('searchbox', { name: '搜尋禮券' });
        await search.fill('小七 １００');
        const card = page.getByRole('article', { name: '7-ELEVEN 數位禮券 100', exact: true });
        await expect(card).toBeVisible();
        await expect(page.getByText('共 1 項', { exact: true })).toBeVisible();
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
        expect(overflow, `${route} at ${width}px`).toBeLessThanOrEqual(0);
      }
    }
  });

  test('Q: redeem one item then visit my-redemptions', async ({ page }) => {
    await login(page, 'aa');
    await page.goto('/shop');
    await page.waitForLoadState('networkidle');

    await expect(page.getByText(/測試禮券僅供體驗/)).toBeVisible();
    const card = page.getByRole('article', { name: '7-ELEVEN 數位禮券 50', exact: true });
    await card.getByRole('button', { name: '立即兌換' }).click();
    const dialog = page.getByRole('dialog');
    await expect(dialog).toContainText('50 問幣');
    await page.screenshot({ path: 'test-results/u-shop-confirm-modal.png', fullPage: false });
    await dialog.getByRole('button', { name: '確認兌換' }).click();
    await expect(page.getByText(/兌換成功/)).toBeVisible();

    // 往 my-redemptions
    await page.goto('/shop/my-redemptions');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/u-shop-my-redemptions.png', fullPage: true });
  });

  test('N: 矩陣題 demo survey 填答頁', async ({ page }) => {
    await login(page, 'aa');
    // 直接走到展示問卷（含 skip logic + 矩陣題 + reverse pair）
    await page.goto('/tasks/33333333-3333-4333-8333-333333333306');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/u-survey-matrix-demo.png', fullPage: true });
  });

  test('R: 問券方 stats 頁 + 四個 export buttons', async ({ page }) => {
    await login(page, 'bb');
    await page.goto('/dashboard/surveys/33333333-3333-4333-8333-333333333301/stats');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/u-stats-with-exports.png', fullPage: true });
  });

  test('navbar 受試者新增「商城」入口', async ({ page }) => {
    await login(page, 'aa');
    await page.waitForLoadState('networkidle');
    await page.screenshot({ path: 'test-results/u-navbar-with-shop.png', fullPage: false, clip: { x: 0, y: 0, width: 1280, height: 100 } });
  });
});
