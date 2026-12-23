import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers/auth';
const prefix = '88888888-8888-4888-8888-88888888';
test.skip(process.env.QW_TRUST_FIXTURES !== '1', '需要隔離的合成測試資料');
const shot = async (p: Page, s: string) => {
  await p.screenshot({
    path: test.info().outputPath(s + '.png'),
    animations: 'disabled',
    fullPage: true,
  });
  expect(await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
};
test.beforeEach(async ({ baseURL }) => {
  expect(baseURL).toMatch(/^http:\/\/(localhost|127\.0\.0\.\d+):\d+$/);
});
for (const width of [1366, 390]) {
  test.describe('隔離 ' + width, () => {
    test.use({
      viewport: { width, height: 860 },
      isMobile: width === 390,
      hasTouch: width === 390,
    });
    test('AI 模型比較與評測範圍', async ({ page }) => {
      await login(page, 'admin');
      await page.goto('/admin/ai-usage');
      await expect(page.getByRole('heading', { name: '供應商與備援' })).toBeVisible();
      await page.getByRole('button', { name: '24 小時', exact: true }).click();
      await expect(page.getByText('近 24 小時 · 不含快取')).toBeVisible();
      for (const vendor of ['Cloudflare', 'OpenRouter', 'NVIDIA', 'DeepSeek', '券問本地題庫']) {
        const card = page.getByRole('article').filter({ hasText: vendor });
        await expect(card).toContainText(
          vendor === 'DeepSeek' ? '已停用' : vendor === '券問本地題庫' ? '可使用' : '未啟用',
        );
      }
      await page.route('**/external/test/report-model', async (route) => {
        expect(route.request().postDataJSON()).toEqual({ model: 'glm-4.7-flash', automatic: true });
        await route.fulfill({ json: {
          ok: false, model: 'glm-4.5-flash', reason: '逾時', ms: 50000,
          attempts: [
            { model: 'glm-4.7-flash', result: '限流（HTTP 429）', ms: 640 },
            { model: 'glm-4.5-flash', result: '逾時', ms: 49360 },
          ],
        } });
      });
      await page.getByRole('button', { name: '測試自動切換' }).click();
      const probe = page.getByRole('status').filter({ hasText: '未扣額度' });
      await expect(probe).toContainText('GLM-4.7-Flash · 限流（HTTP 429） · 640 ms');
      await expect(probe).toContainText('GLM-4.5-Flash · 逾時 · 49.4 秒');
      await shot(page, 'performance-' + width);
      await page.getByRole('button', { name: '審核準確度' }).click();
      await expect(page.getByRole('heading', { name: 'GLM-4.5-Flash', exact: true })).toBeVisible();
      await expect(page.getByText(/相同的 1020 個合成案例/)).toBeVisible();
      await expect(page.getByRole('heading',{name:'自動審核維持現況'})).toBeVisible();
      await page.getByText(/近 30 天本版實際複核/).click();
      await page.getByRole('button',{name:'取得一筆抽查'}).click();
      await expect(page.getByText('目前沒有符合抽查條件的答卷。')).toBeVisible();
      await page.getByText(/獨立案例盲評 · 已確認/).click();
      const blind = page.locator('details').filter({has:page.getByText(/獨立案例盲評 · 已確認/)});
      await expect(blind.getByRole('button',{name:'判為正常'})).toBeVisible();
      await expect(blind.getByRole('button',{name:'判為異常'})).toBeVisible();
      await blind.getByRole('button',{name:'稍後重看'}).click();
      await expect(blind.getByText('已儲存本次盲評。')).toBeVisible();
      await expect(blind.getByText(/已確認 0 \/ 100/)).toBeVisible();
      await page.getByText(/獨立驗證與雙模型複核/).click();
      await expect(page.getByText(/模擬以 4.5 初判/)).toBeVisible();
      await page.getByText(/同批比較與誤判案例庫/).click();
      await page.getByLabel('篩選誤判類型').selectOption('invalid');
      await expect(page.getByLabel('篩選誤判類型')).toHaveValue('invalid');
      await shot(page, 'accuracy-' + width);
      await page.getByRole('button', { name: '運行效能' }).click();
      await expect(page.getByRole('heading', { name: '供應商與備援' })).toBeVisible();
    });
    test('管理員確認背景工作與共用報告狀態', async ({ page }) => {
      await login(page, 'admin');
      await page.goto('/admin/operations');
      await page.getByRole('button', { name: '系統健康', exact: true }).click();
      await expect(page.getByText(/產生中 0.*可重用 0.*逾時 0/)).toBeVisible();
      await expect(page.getByText('背景任務與復原')).toBeVisible();
      await shot(page, 'health-' + width);
    });
    test('待審鎖定與公開連結', async ({ page }) => {
      await login(page, 'surveyor');
      await page.goto('/mutual/' + prefix + '8803');
      await expect(page.getByRole('heading', { name: /等候人工複核/ })).toBeVisible();
      await expect(page.getByRole('button', { name: '送出填答' })).toHaveCount(0);
      await shot(page, 'pending-' + width);
      await page.goto('/mutual');
      await expect(page.getByText('等候人工複核', { exact: true })).toBeVisible();
      await shot(page, 'pair-list-' + width);
      const blocked = page.waitForResponse(
        (r) => r.url().includes('/api/v1/tasks/' + prefix + '8203') && r.request().method() === 'GET',
        { timeout: 13000 },
      );
      await page.goto('/tasks/' + prefix + '8203');
      expect((await blocked).status()).toBe(404);
      await expect(page.getByRole('heading', { name: /問卷不存在/ })).toBeVisible();
      await expect(page.getByText('請分享最近一次印象深刻的體驗')).toHaveCount(0);
    });
    test('草稿與輸入欄位篩選', async ({ page }) => {
      const saves: string[] = [];
      page.on('request', (r) => {
        if (r.url().endsWith('/draft') && r.postDataJSON()?.op === 'save') saves.push(r.postData()!);
      });
      await page.goto('/s/' + prefix + '8001');
      await expect(page.getByText(/標記為個資/)).toBeVisible();
      const first = page.getByRole('textbox', { name: /散步/ });
      const second = page.getByRole('textbox', { name: /聯絡電話/ });
      await first.fill('河濱步道');
      await second.fill('private-test-0000');
      await expect(page.getByText(/草稿已同步至雲端/)).toBeVisible();
      expect(saves.join('')).toContain('河濱步道');
      expect(saves.join('')).not.toContain('private-test-0000');
      expect(
        await page.evaluate(() =>
          JSON.stringify([localStorage, sessionStorage]).includes('private-test-0000'),
        ),
      ).toBe(false);
      await page.reload();
      await page
        .getByRole('button', {
          name: /繼續填答|接續作答|恢復草稿|接續填答|從上次|繼續作答/,
        })
        .first()
        .click({ timeout: 8000 });
      await expect(first).toHaveValue('河濱步道');
      await expect(second).toHaveValue('');
      await shot(page, 'privacy-' + width);
    });
  });
}
test('獨立兩個帳號提交站內問卷與遮蔽', async ({ browser, baseURL }) => {
  const a = await browser.newPage({
    baseURL,
    viewport: { width: 1366, height: 900 },
  });
  const b = await browser.newPage({
    baseURL,
    viewport: { width: 390, height: 844 },
    isMobile: true,
    hasTouch: true,
  });
  try {
    await login(a, 'surveyor');
    await login(b, 'respondent');
    const path = '/mutual/' + prefix + '8805';
    for (const page of [a, b]) {
      await page.goto(path);
      await page
        .getByRole('textbox', { name: /請分享/ })
        .fill('最喜歡在河邊散步，尤其傍晚吹著微風很舒服，測試信箱 demo@example.test');
      const post = page.waitForResponse(
        (r) => r.url().endsWith('/submit') && r.request().method() === 'POST',
      );
      await page.getByRole('button', { name: '送出填答' }).click();
      const res = await post;
      expect(res.status()).toBeLessThan(300);
      await page.waitForURL('**/mutual');
      if (page === a) {
        await page.goto(path);
        await expect(page.getByText('你的填答已送出')).toBeVisible();
      }
    }
    for (const [i, page] of [a, b].entries()) {
      await page.goto(path);
      await expect(page.getByText(/最喜歡在河邊/)).toBeVisible();
      await expect(page.getByText(/demo@example/)).toHaveCount(0);
      await shot(page, 'unlocked-' + (i === 0 ? '1366' : '390'));
    }
  } finally {
    await a.close();
    await b.close();
  }
});

test('匿名直連仍不顯示互惠問卷內容', async ({ page }) => {
  const blocked = page.waitForResponse(
    (r) => r.url().includes('/public/tasks/' + prefix + '8203') && r.request().method() === 'GET',
    { timeout: 12000 },
  );
  await page.goto('/s/' + prefix + '8203');
  expect((await blocked).status()).toBe(404);
  await expect(page.getByText('請分享最近一次印象深刻的體驗')).toHaveCount(0);
});
test('管理員複核互惠不得送入一般問卷重審佇列', async ({ page }) => {
  await login(page, 'admin');
  await page.goto('/admin/responses');
  const pending = page.getByRole('group', { name: '候審範例・乙卷', exact: true });
  await expect(pending.getByText('互惠配對', { exact: true })).toBeVisible();
  await expect(pending.getByRole('button', { name: '重新審核', exact: true })).toHaveCount(0);
  await shot(page, 'manual-review');
  await page.getByRole('button', { name: /比較模型與盲評/ }).click();
  await expect(page.getByRole('heading', { name: 'GLM-4.7-Flash', exact: true })).toBeVisible();
  await page.getByRole('button', { name: '不確定', exact: true }).click();
  await expect(page.getByText(/人工盲評 · 已標註 1 \/ 1020/)).toBeVisible();
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '人工盲評標籤' }).click();
  await shot(page, 'calibration-390');
  await page.getByRole('button', { name: /AI 審核校準/ }).click();
  await page.setViewportSize({ width: 1366, height: 900 });
  const approved = page.waitForResponse(
    (r) => r.url().endsWith('/' + prefix + '8903/approve') && r.request().method() === 'POST',
    { timeout: 12000 },
  );
  await pending.getByRole('button', { name: '核准有效' }).click({ timeout: 6000 });
  expect((await approved).status()).toBe(200);
  await expect(page.getByText('候審範例・乙卷')).toHaveCount(0);
});
