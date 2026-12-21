import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';

test.skip(process.env.QW_TRUST_FIXTURES !== '1', 'only the disposable preview');
test('手機與桌機私密圖片、遮蔽、裁切、解鎖與權限', async ({ browser, baseURL }, info) => {
  test.setTimeout(110000);
  expect(baseURL).toBe('http://127.0.0.63:3460');
  const pair = '/mutual/88888888-8888-4888-8888-888888888802';
  const a = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  const b = await browser.newPage({ baseURL, viewport: { width: 1366, height: 900 } });
  try {
    await b.setContent(
      '<div style="width:600px;padding:60px 24px;font:36px Arial;background:#f7f5ed;color:#142634;">Survey complete<br/><br/>sample@example.test<br/><br/>Thank you</div>',
    );
    const file = { name: 'test.png', mimeType: 'image/png', buffer: await b.locator('div').screenshot() };
    await login(a, 'surveyor');
    await login(b, 'respondent');
    const external: string[] = [];
    for (const [index, page] of [a, b].entries()) {
      await page.goto(pair);
      const input = page.getByLabel('選擇圖片', { exact: true });
      await expect(input).toBeAttached();
      if (index === 1) await expect(page.getByText('查看對方截圖')).toHaveCount(0);
      const send = page.getByRole('button', { name: '送出截圖' });
      await input.setInputFiles(file);
      const canvas = page.getByLabel('截圖編輯區');
      await expect(canvas).toBeVisible();
      await expect(send).toBeDisabled();
      if (index === 0) {
        page.on('request', (r) => {
          if (!r.url().startsWith('http://127.0.0.63:') && r.url().startsWith('http'))
            external.push(new URL(r.url()).host);
        });
        await page.getByRole('button', { name: '偵測並遮蔽' }).click();
        await expect(page.getByText(/已遮蔽.*行疑似個資/)).toBeVisible({ timeout: 49000 });
        expect(external).toEqual([]);
      } else {
        const box = await canvas.boundingBox();
        if (!box) throw Error();
        await page.mouse.move(box.x + 5, box.y + box.height * 0.35);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width - 5, box.y + box.height * 0.65);
        await page.mouse.up();
        await expect(page.getByRole('button', { name: '復原' })).toBeEnabled();
        await page.getByRole('button', { name: '裁切' }).click();
        await page.mouse.move(box.x + 1, box.y + 2);
        await page.mouse.down();
        await page.mouse.move(box.x + box.width - 4, box.y + box.height - 4);
        await page.mouse.up();
        expect(await canvas.evaluate((c) => (c as HTMLCanvasElement).width)).toBeLessThan(648);
      }
      await page.getByLabel(/我已檢查圖片/).check();
      expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
      await page.screenshot({ path: info.outputPath('edit-' + index + '.png'), fullPage: true });
      const response = page.waitForResponse(
        (r) => r.url().endsWith('/proof/image') && r.request().method() === 'POST',
      );
      await send.click();
      expect((await response).ok()).toBe(true);
      await expect(page.getByText('你已上傳截圖')).toBeVisible();
      if (index === 0) {
        await expect(page.getByText('查看對方截圖')).toHaveCount(0);
        expect((await page.request.get('http://127.0.0.63:3461/api/v1' + pair + '/proof/a')).status()).toBe(
          401,
        );
      }
    }
    await a.reload();
    for (const page of [a, b]) {
      await page.getByRole('button', { name: '查看對方截圖' }).click();
      const image = page.getByAltText('互惠完成截圖');
      await expect(image).toBeVisible();
      expect(await image.getAttribute('src')).toMatch(/^blob:/);
      await expect
        .poll(() => image.evaluate((el) => (el as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(100);
      await page.getByRole('button', { name: '收起截圖' }).click();
      await expect(image).toHaveCount(0);
    }
  } finally {
    await a.close();
    await b.close();
  }
});
