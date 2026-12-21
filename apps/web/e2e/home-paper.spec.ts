import { expect, test } from '@playwright/test';

test('左右翻頁可用滑鼠及鍵盤觸發，按鈕固定不移動', async ({ page }) => {
  await page.emulateMedia({ reducedMotion: 'no-preference' });
  await page.goto('/');
  const panels = page.getByRole('article');
  const left = panels.first().locator('svg[data-turning]');
  const right = panels.last().locator('svg[data-turning]');
  const create = page.getByRole('link', { name: '建立問卷' });
  const explore = page.getByRole('link', { name: '探索問卷' });

  const before = await create.boundingBox();
  await create.hover();
  await expect(left).toHaveCSS('transform', /matrix3d/);
  await expect(right).toHaveCSS('transform', 'none');
  await page.getByRole('banner').hover();
  await create.focus();
  await page.keyboard.press('Tab');
  await expect(explore).toBeFocused();
  await expect(right).toHaveCSS('transform', /matrix3d/);
  await expect(left).toHaveCSS('transform', 'none');
  expect(await create.boundingBox()).toEqual(before);
});

test.describe('手機首頁', () => {
  test.use({ hasTouch: true, isMobile: true, viewport: { width: 390, height: 844 } });

  test('窄螢幕仍左右對稱，兩個入口都可在首屏點選', async ({ page }) => {
    await page.goto('/');
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 640 });
      const buttons = page.getByRole('article').getByRole('link');
      const [left, right] = await buttons.evaluateAll((nodes) =>
        nodes.map((node) => node.getBoundingClientRect().toJSON()),
      );
      expect(left.y).toBeCloseTo(right.y);
      expect(left.width).toBeCloseTo(right.width);
      expect(left.right).toBeLessThan(width / 2);
      expect(right.left).toBeGreaterThan(width / 2);
      expect(left.x).toBeCloseTo(width - right.right, 0);
      expect(left.height).toBeGreaterThanOrEqual(44);
      expect(left.bottom).toBeLessThan(640);
      expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBe(width);
    }
  });

  test('輕觸單側會翻動再復位，減少動態效果時維持靜止', async ({ page }) => {
    await page.emulateMedia({ reducedMotion: 'no-preference' });
    await page.goto('/');
    const panel = page.getByRole('article').last();
    const sheet = panel.locator('svg[data-turning]');
    const heading = panel.getByRole('heading', { name: '我要填問卷' });
    await heading.tap();
    await expect(sheet).toHaveCSS('transform', /matrix3d/);
    await expect(sheet).toHaveAttribute('data-turning', 'false');
    await expect(sheet).toHaveCSS('transform', 'none');
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await heading.tap();
    await expect(sheet).toBeHidden();
    await expect(sheet).toHaveAttribute('data-turning', 'false');
    await expect(panel.getByRole('link', { name: '探索問卷' })).toBeVisible();
  });
});
