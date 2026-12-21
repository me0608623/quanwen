import { expect, test, type Locator } from '@playwright/test';
import { login } from './helpers/auth';

// Only for solid action buttons. Text over the textured banners needs visual review.
async function expectReadableAction(action: Locator) {
  await expect(action).toBeVisible();
  const contrast = () => action.evaluate((button) => {
    function luminance(rgb: string) {
      const [r, g, b] = rgb.match(/\d+/g)!.map(Number).map((n) => n / 255)
        .map((v) => v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    }
    const style = getComputedStyle(button);
    if (!style.backgroundColor.startsWith('rgb(')) return 0;
    const text = luminance(style.color);
    const fill = luminance(style.backgroundColor);
    return (Math.max(text, fill) + 0.05) / (Math.min(text, fill) + 0.05);
  });
  await expect.poll(contrast).toBeGreaterThanOrEqual(4.5);
}

for (const width of [1366, 360]) {
  test(`會員導覽、問卷篩選、互惠與商店（${width}px）`, async ({ page }) => {
    await page.setViewportSize({ width, height: 800 });
    const errors: string[] = [];
    page.on('pageerror', (error) => errors.push(error.message));
    await login(page, 'surveyor');
    await page.reload();
    const nav = page.getByRole('navigation', { name: '主要導覽' });
    async function visit(path: string, title: string) {
      if (width < 1024) await nav.getByRole('button', { name: '開啟選單' }).click();
      await nav.locator(`a[href="/${path}"]`).filter({ visible: true }).click();
      await expect(page.getByRole('heading', { name: title, level: 1 })).toBeVisible();
      await expect(nav.getByRole('button', { name: '關閉選單' })).toBeHidden();
    }
    async function checkWidth() {
      await expect
        .poll(() => page.evaluate(() => document.documentElement.scrollWidth))
        .toBeLessThanOrEqual(width);
    }
    await expect(page.getByRole('heading', { level: 1, name: '我的問卷' })).toBeVisible();
    await expectReadableAction(page.getByRole('link', { name: '新增問卷', exact: true }));
    await checkWidth();

    await visit('tasks', '填問卷賺獎勵');
    await expect(page.getByText('可填總數', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /一般問卷/ })).toHaveAttribute('aria-selected', 'true');
    await page.getByRole('searchbox', { name: '搜尋問卷標題' }).fill('紙頁');
    await page.getByRole('button', { name: '只看加急' }).click();
    await page.getByRole('button', { name: '清除篩選' }).click();
    await expect(page.getByRole('searchbox', { name: '搜尋問卷標題' })).toHaveValue('');
    await page.getByRole('tab', { name: /未完成問卷/ }).click();
    await expect(page.getByRole('tab', { name: /未完成問卷/ })).toHaveAttribute('aria-selected', 'true');
    await checkWidth();

    await visit('mutual', '互惠問卷');
    await page.getByRole('button', { name: '互惠問卷規則' }).click();
    const rules = page.getByRole('dialog', { name: '互惠問卷規則' });
    await expect(rules).toBeVisible();
    await page.keyboard.press('Escape');
    await expect(rules).toBeHidden();
    const match = page.getByRole('button', { name: '指定填寫' });
    await expect(match).toBeDisabled();
    const disabledColor = await match.evaluate(el => getComputedStyle(el).backgroundColor);
    await page.getByLabel('輸入互惠編號或問卷 ID').fill('sample');
    await expect(match).toBeEnabled();
    await expect(match).not.toHaveCSS('background-color', disabledColor);
    await expectReadableAction(match);
    await checkWidth();

    await visit('shop', '獎勵商店');
    const points = page.getByRole('button', { name: /可用積分/ });
    await points.click();
    await expect(points).toHaveAttribute('aria-pressed', 'true');
    const search = page.getByRole('searchbox', { name: '搜尋禮券' });
    await search.fill('咖啡');
    await page.getByRole('button', { name: '清除搜尋' }).click();
    await expect(search).toHaveValue('');
    await page.getByRole('button', { name: '立即兌換', exact: true }).first().click();
    const review = page.getByRole('dialog', { name: '確認兌換' });
    await expect(review.getByText('本次扣除')).toBeVisible();
    await expect(review.getByText('兌換後餘額')).toBeVisible();
    await expectReadableAction(review.getByRole('button', { name: '確認兌換' }));
    await review.getByRole('button', { name: '取消' }).click();
    await expect(review).toBeHidden();
    await expect(points).toHaveAttribute('aria-pressed', 'true');
    expect(errors).toEqual([]);
    await checkWidth();
  });
}

test('填答者直接開啟問卷清單時保留封閉試填入口', async ({ page }) => {
  const errors: string[] = [];
  page.on('pageerror', (error) => errors.push(error.message));
  await login(page, 'respondent');
  await page.goto('/tasks');
  await expect(page.getByText(/封閉試填.*輸入邀請碼/)).toBeVisible();
  await expect(page.getByRole('tab', { name: /企業品牌問卷/ })).toBeVisible();
  expect(errors).toEqual([]);
});
