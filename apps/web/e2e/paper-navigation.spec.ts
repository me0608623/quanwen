import { expect, test } from '@playwright/test';

// The public, two-question fitness fixture in the local API seed. No answers
// are submitted, and no member session or existing drafts are needed.
for (const width of [1366, 390, 320]) {
  test('填答題號、選項與跳至最後一題 ' + width, async ({ page }) => {
    const height = width > 400 ? 920 : 800;
    await page.setViewportSize({ width, height });
    await page.goto('/s/33333333-3333-4333-8333-333333333303');
    const first = page.getByRole('radio', { name: '記錄運動' });
    await expect(first).not.toBeChecked();
    const numbers = page.locator('.sd-question .sd-element__num');
    await expect(numbers).toHaveCount(2);
    const clipped = await numbers.evaluateAll(nodes => nodes.some(number => {
      const paper = number.closest('.sd-question')!.getBoundingClientRect();
      const box = number.getBoundingClientRect();
      return box.width <= 0 || box.left < paper.left || box.right > paper.right;
    }));
    expect(clipped).toBe(false);
    const labels = page.getByText(/^(記錄運動|跟著課程訓練|追蹤飲食|其他)$/);
    const styles = await labels.evaluateAll(nodes => nodes.map(node => {
      const style = getComputedStyle(node);
      return [style.color, style.backgroundColor, style.fontWeight, style.fontSize].join('/');
    }));
    expect(styles).toHaveLength(4);
    expect(new Set(styles).size).toBe(1);
    const second = page.getByRole('button', { name: '第 2 題', exact: true });
    await second.click();
    const field = page.getByRole('textbox', { name: /改善哪些地方/ });
    await expect(field).toBeFocused();
    await expect.poll(async () => field.evaluate(el => el.getBoundingClientRect().bottom))
      .toBeLessThanOrEqual(height - (width < 768 ? 54 : 0));
    await expect(second).toHaveAttribute('aria-current', 'step');
    await expect(first).not.toBeChecked();
    await page.getByRole('button', { name: '第 1 題', exact: true }).click();
    await expect(page.getByText('記錄運動', { exact: true })).toBeInViewport();
    await expect(first).not.toBeChecked();
    await expect(page.getByRole('progressbar', { name: '目前可見題目的填答進度' }))
      .toHaveAttribute('aria-valuenow', '0');
  });
}
