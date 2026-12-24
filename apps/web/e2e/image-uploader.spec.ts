import { expect, test } from '@playwright/test';
import { login } from './helpers/auth';

test.use({ hasTouch: true, isMobile: true });

test('手機橫向和平板不需懸停就能看見並移除封面與題目圖片', async ({ page }) => {
  await login(page, 'surveyor');
  const id = '33333333-3333-4333-8333-333333333340';
  const image = '/uploads/touch-test.svg';
  await page.route('**' + image, route => route.fulfill({
    contentType: 'image/svg+xml', body: '<svg xmlns="http://www.w3.org/2000/svg" width="80" height="60"/>',
  }));
  await page.route(`**/api/v1/surveys/${id}`, route => route.fulfill({ json: {
    id, title: '圖片顯示測試', type: 'standard', status: 'draft', coverImageUrl: image,
    updatedAt: '2026-01-01T00:00:00.000Z',
    questions: [{ title: '問題', type: 'text', sortOrder: 0, imageUrl: image }],
  } }));
  await page.goto(`/dashboard/surveys/${id}`);
  const actions = page.getByRole('button', { name: /^(換圖|更換圖片|移除)$/ });
  await expect(actions).toHaveCount(4);
  // Measure the final state, not a partially visible frame during rotation.
  await page.addStyleTag({ content: '* { transition: none !important; }' });
  // Playwright's toBeVisible() accepts fully transparent controls.
  for (const [width, height] of [[390, 844], [667, 320], [1024, 768]]) {
    await page.setViewportSize({ width, height });
    expect(await actions.evaluateAll(nodes =>
      nodes.filter(node => node.checkVisibility({ opacityProperty: true })).length,
    ), `觸控寬度 ${width}`).toBe(4);
  }
  for (const alt of ['封面圖片', '已上傳圖片']) {
    const image = page.getByAltText(alt, { exact: true });
    await image.locator('..').getByRole('button', { name: '移除' }).tap();
    await expect(image).toHaveCount(0);
  }
});
