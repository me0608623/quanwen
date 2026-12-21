import { test, expect } from '@playwright/test';

for (const width of [320, 390, 430]) {
  test.describe('行動版長問卷 ' + width, () => {
    test.use({ viewport: { width, height: 810 }, hasTouch: true, isMobile: true });
    test('複選矩陣、長題號導覽、縮小可視高度及找必答', async ({ page }) => {
      const id = '33333333-3333-4333-8333-333333333303';
      const questions = Array.from({ length: 20 }, (_, i) => ({
        id: 'q' + i, sortOrder: i, options: [], isRequired: true,
        ...(i ? { title: '回饋意見 ' + (i + 1), type: 'text' } : {
          title: '請逐列勾選所有符合的選項', type: 'matrix',
          config: { matrix: { rows: ['服務', '餐點'], columns: ['符合期待', '值得推薦'], multiple: true } },
        }),
      }));
      await page.route('**/api/v1/public/tasks/' + id, route => route.fulfill({
        json: { id, title: '體驗回饋問卷', questions, rewardPoints: 0 },
      }));
      await page.goto('/s/' + id);
      const rail = page.getByRole('navigation', { name: '題號導覽' });
      const progress = page.getByRole('progressbar', { name: '目前可見題目的填答進度' });
      const choices = page.locator('.sd-question').first().locator('label:has(input[type=checkbox])');
      await expect(choices).toHaveCount(4);
      await choices.nth(0).tap();
      await choices.nth(1).tap();
      await expect(page.locator('.sd-question input[type=checkbox]:checked')).toHaveCount(2);
      await expect(progress).toHaveAttribute('aria-valuenow', '0');
      await choices.nth(2).tap();
      await expect(progress).toHaveAttribute('aria-valuenow', '1');
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
      const field = page.getByRole('textbox', { name: /回饋意見 18/ });
      await field.focus();
      const current = rail.getByRole('button', { name: '第 18 題', exact: true });
      await expect(current).toHaveAttribute('aria-current', 'step');
      await expect(current).toBeInViewport({ ratio: 0.95 });
      await page.setViewportSize({ width, height: 380 });
      await expect.poll(() => field.evaluate(el => {
        const rect = el.getBoundingClientRect();
        const bottom = document.querySelector('nav[aria-label="題號導覽"]')!.getBoundingClientRect().bottom;
        return rect.top >= bottom && rect.bottom <= innerHeight;
      })).toBe(true);
      await field.fill('意見');
      await page.setViewportSize({ width, height: 810 });
      await rail.getByRole('button', { name: '找必答，前往第 2 題' }).tap();
      await expect(page.getByRole('textbox', { name: /回饋意見 2$/ })).toBeFocused();
      await expect(rail.getByRole('button', { name: '第 2 題', exact: true })).toBeInViewport();
      await expect(progress).toHaveAttribute('aria-valuenow', '2');
    });
  });
}
