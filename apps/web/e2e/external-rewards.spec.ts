import { test, expect, type Page } from '@playwright/test';
import { login } from './helpers/auth';

test.skip(process.env.QW_TRUST_FIXTURES !== '1', '只使用本機隔離帳號和合成回覆');
const fit = async (page: Page) => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - innerWidth)).toBeLessThanOrEqual(1);
};
for (const width of [1366, 390]) {
  test.describe('外部表單 ' + width, () => {
    const viewport = { width, height: 860 };
    const touch = width === 390;
    test.use({ viewport, isMobile: touch, hasTouch: touch });
    test('建立、跨帳號領碼、重新開啟、核對及查獎', async ({ page, browser, baseURL }) => {
      expect(baseURL).toBe('http://127.0.0.63:3460');
      const participant = await browser.newPage({ baseURL, viewport, hasTouch: touch, isMobile: touch });
      try {
        await login(page, 'surveyor');
        await page.getByRole('link', { name: '外部問卷獎勵', exact: true }).click();
        const title = '問卷測試 ' + width;
        const add = page.getByRole('button', { name: '新增活動' });
        await expect(add.or(page.getByLabel('活動名稱'))).toBeVisible();
        if (await add.isVisible()) await add.click();
        await expect(page.getByRole('option', { name: /Google 表單自動同步/ })).toHaveJSProperty(
          'disabled',
          true,
        );
        await page.getByLabel('活動名稱').fill(title);
        await page.getByLabel('外部填答網址').fill('https://example.org/test');
        await page.getByLabel('有效份數上限').fill('1');
        if (touch) await page.getByLabel('問幣抽獎').check();
        await fit(page);
        await page.getByRole('button', { name: '預留問幣並建立活動' }).click();
        const card = page.getByRole('article', { name: title });
        await expect(card).toContainText('仍預留 5 問幣');
        await fit(page);
        const href = await card.getByRole('link', { name: '活動網址' }).getAttribute('href');
        expect(href).toMatch(/^http:\/\/127\.0\.0\.63:3460\/tasks\/external\/[a-f0-9-]+$/);
        await login(participant, 'respondent');
        await participant.goto(href!);
        await participant.getByRole('button', { name: '領取專屬識別碼' }).click();
        const field = participant.getByLabel('我的識別碼');
        await expect(field).toHaveValue(/^QW[A-F0-9]{24}$/);
        const code = await field.inputValue();
        await expect(participant.getByRole('link', { name: '開啟外部表單' })).toHaveAttribute(
          'href',
          'https://example.org/test',
        );
        await participant.reload();
        await expect(field).toHaveValue(code);
        await fit(participant);
        await card.getByLabel('券問識別碼').fill(code);
        await card.getByLabel('外部回覆編號').fill('R-001');
        await card.getByRole('button', { name: touch ? '確認抽獎資格' : '確認並發放問幣' }).click();
        await expect(card).toContainText('已發放 5 問幣');
        await participant.reload();
        await expect(participant.getByRole('article', { name: title })).toContainText('已入帳 5 問幣');
        await expect(field).toHaveCount(0);
        await expect(card.getByLabel('券問識別碼')).toHaveCount(0);
        if (touch) {
          await participant.getByText('查驗抽獎紀錄').click();
          await participant.getByRole('button', { name: '查看開獎結果' }).click();
          await expect(participant.getByText(/我的票 · 中獎/)).toBeVisible();
        }
        await fit(participant);
        await expect(participant.getByRole('button', { name: '逐題統計與 AI 洞察' })).toHaveCount(0);
        await card.getByRole('button', { name: '逐題統計與 AI 洞察' }).click();
        await card.getByText('從試算表匯入已核對的回覆').click();
        await card
          .getByLabel('貼上含標題列的資料')
          .fill('外部回覆編號\t滿意度\t因素[價格|口味|包裝]\nR-001\t8\t口味|價格');
        await card.getByRole('button', { name: '匯入統計' }).click();
        await expect(card.getByText('平均 8 分')).toBeVisible();
        await expect(card.getByText('1 人 · 100%', { exact: true })).toHaveCount(3);
        await card.getByRole('button', { name: '匯入統計' }).click();
        await expect(card).toContainText('已新增 0 份，略過 1 份');
        await card.getByLabel('洞察模型').selectOption('glm-4.5-flash');
        await card.getByRole('button', { name: '產生 AI 洞察' }).click();
        await expect(card.getByText(/顯示本地摘要/)).toBeVisible();
        await expect(card).toContainText('已發放 5 問幣');
        await fit(page);
        await checkGoogleConsentUi(page);
      } finally {
        await participant.close();
      }
    });
  });
}

async function checkGoogleConsentUi(page: Page) {
  // Simulated redirect and responses only. No Google credentials or calls leave localhost.
  const item = {
    id: '11111111-1111-4111-8111-111111111111',
    title: '模擬表單授權',
    link: 'https://docs.google.com/forms/d/e/example/viewform',
    mode: 'fixed',
    capacity: 10,
    slots: 10,
    amount: 1,
    verified: 0,
    issued: 0,
    paid: 0,
    deadline: new Date(Date.now() + 86400000).toISOString(),
    google: true,
    connected: false,
    collecting: false,
  };
  let grants = 0;
  let returning = false;
  let release!: () => void;
  const stale = new Promise<void>((resolve) => {
    release = resolve;
  });
  const state = '1'.repeat(64);
  await page.route(/^http:\/\/127\.0\.0\.63:3461\/api\/v1\/external/, async (route) => {
    const request = route.request(),
      path = new URL(request.url()).pathname;
    if (path.endsWith('/statistics/enable')) {
      item.collecting = true;
      return route.fulfill({ json: { enabled: true } });
    }
    if (path.endsWith('/statistics'))
      return route.fulfill({
        json: {
          total: 1,
          changed: false,
          questions: [
            {
              title: '餐點',
              kind: 'single',
              number: 1,
              answered: 1,
              missing: 0,
              average: null,
              options: [{ label: '麵', count: 1, percent: 100 }],
            },
          ],
        },
      });
    if (path.endsWith('/insights')) {
      expect(request.postDataJSON()).toEqual({ model: 'glm-4.7-flash', total: 1 });
      return route.fulfill({
        json: {
          model: 'glm-4.7-flash',
          total: 1,
          items: [{ number: 1, title: '餐點', evidence: '1 份有作答。', action: '繼續收集回覆。' }],
        },
      });
    }
    if (request.method() === 'GET') {
      const snapshot = { ...item };
      // Keep the pre-grant read in flight until the connected controls are visible.
      if (returning && !grants) await stale;
      return route.fulfill({ json: { google: true, items: [snapshot] } });
    }
    if (path.endsWith('/google/complete')) {
      expect(request.postDataJSON()).toEqual({ code: 'fake', state });
      grants++;
      item.connected = true;
    } else if (path.endsWith('/google')) {
      returning = true;
      return route.fulfill({
        json: { url: 'http://127.0.0.63:3460/dashboard/external?fixture=1#code=fake&state=' + state },
      });
    } else if (path.endsWith('/sync')) {
      item.verified = 1;
      item.paid = 1;
      return route.fulfill({ json: { accepted: 1 } });
    } else if (path.endsWith('/disconnect')) item.connected = false;
    else return route.abort();
    return route.fulfill({ json: { id: item.id } });
  });
  await page.reload();
  await page.getByLabel('Google 表單編輯網址').fill('https://docs.google.com/forms/d/example/edit');
  await page.getByRole('button', { name: '前往 Google 授權' }).click();
  try {
    await expect(page.getByText('授權完成，系統將自動同步。')).toBeVisible();
    await expect(page.getByRole('button', { name: '立即同步' })).toBeVisible();
  } finally {
    release();
  }
  expect(new URL(page.url()).hash).toBe('');
  await page.getByRole('button', { name: '立即同步' }).click();
  await expect(page.getByText(/本次新增 1 份/)).toBeVisible();
  expect(grants).toBe(1);
  await page.getByRole('button', { name: '逐題統計與 AI 洞察' }).click();
  await page.getByRole('button', { name: '啟用逐題統計' }).click();
  await expect(page.getByText('已統計 1 份 · 已核對 1 份')).toBeVisible();
  await expect(page.getByText(/等待下次自動同步/)).toHaveCount(0);
  await page.getByRole('button', { name: '產生 AI 洞察' }).click();
  await expect(page.getByText('使用模型 glm-4.7-flash · 1 份')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Q1 餐點' })).toContainText('100%');
  await fit(page);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: '中斷連線' }).click();
  await expect(page.getByLabel('Google 表單編輯網址')).toBeVisible();
}
