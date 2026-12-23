import { test, expect, type Page } from '@playwright/test';
import { strToU8, zipSync } from 'fflate';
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
        const outcome=card.getByRole('region',{name:'活動成效'});
        await expect(outcome).toContainText('100%');
        await expect(outcome).toContainText('每份核對成本5 問幣');
        await outcome.getByText('查看計算方式與預算').click();
        await expect(outcome).toContainText('預留 0 · 已退 0');
        await expect(participant.getByRole('region',{name:'活動成效'})).toHaveCount(0);
        await fit(page);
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
    test('問幣收支風險與預估虧損', async ({ page, baseURL }) => {
      expect(baseURL).toBe('http://127.0.0.63:3460');
      await login(page, 'admin');
      await page.goto('/admin/operations');
      await page.getByRole('button', { name: '問幣與風險' }).click();
      await expect(page.getByText('全站問幣與待履約餘額')).toBeVisible();
      await expect(page.getByText('不同參與人數的損益')).toBeVisible();
      await expect(page.getByText('兌券成本與庫存')).toBeVisible();
      await expect(page.getByRole('region', { name: '日結核對' })).toContainText('完整日');
      await expect(page.getByRole('region', { name: '關聯與申訴' })).toContainText('申訴改判率');
      await expect(page.getByText('合計履約成本試算')).toBeVisible();
      await page.getByLabel('活躍者參與率 %').fill('25');
      await expect(page.getByText('1,000 人 · 400 份', { exact: true })).toBeVisible();
      await page.getByLabel('履約成本占兌換問幣 %').fill('101');
      await expect(page.getByText('請輸入 0 至 100，最多兩位小數。')).toBeVisible();
      await page.getByLabel('履約成本占兌換問幣 %').fill('80');
      await page.getByLabel('手續費率 %').fill('11.5');
      await expect(page.getByText(/損益兩平至少 1,000 份/)).toBeVisible();
      await expect(page.getByText(/毛利率 0% · 預估可覆蓋成本/)).toBeVisible();
      await page.getByLabel('統計期間').selectOption('1');
      await expect(page.getByRole('region', { name: '每日問幣明細' }).locator('tbody tr')).toHaveCount(1);
      await expect(page.getByLabel('手續費率 %')).toHaveValue('11.5');
      await expect(page.getByText(/毛利率 0% · 預估可覆蓋成本/)).toBeVisible();
      await page.getByLabel('手續費率 %').fill('0');
      await expect(page.getByText(/毛利率 — · 預估虧損/)).toBeVisible();
      await fit(page);
    });
    test('預填、暫緩、人工核准、研究分組、CSV 與試算表往返', async ({ page, browser, baseURL }) => {
      expect(baseURL).toBe('http://127.0.0.63:3460');
      const person = await browser.newPage({ baseURL, viewport, hasTouch: touch, isMobile: touch });
      try {
        await login(page, 'surveyor');
        await page.goto('/dashboard/external');
        const add = page.getByRole('button', { name: '新增活動' });
        await expect(add.or(page.getByLabel('活動名稱'))).toBeVisible();
        if (await add.isVisible()) await add.click();
        const title = '進階問卷 ' + width;
        await page.getByLabel('活動名稱').fill(title);
        await page
          .getByLabel('外部填答網址')
          .fill('https://docs.google.com/forms/d/e/synthetic/viewform?usp=pp_url&entry.123=QWTEST');
        await expect(page.getByText(/已辨識預填欄位/)).toBeVisible();
        for (const name of ['模擬領碼', '模擬交卷', '模擬核准與重送'])
          await page.getByRole('button', { name, exact: true }).click();
        await expect(page.getByText(/再次提交同一編號增加 0 問幣/)).toBeVisible();
        await page.getByLabel('啟用進階研究分析').check();
        await page.getByLabel('有效份數上限').fill('1');
        await page.getByLabel('每份問幣').fill('1');
        await page.getByRole('button', { name: '預留問幣並建立活動' }).click();
        const card = page.getByRole('article', { name: title });
        const link = await card.getByRole('link', { name: '活動網址' }).getAttribute('href');
        await login(person, 'respondent');
        await person.goto(link!);
        await person.getByRole('button', { name: '領取專屬識別碼' }).click();
        const code = await person.getByLabel('我的識別碼').inputValue();
        const url = new URL((await person.getByRole('link', { name: '開啟外部表單' }).getAttribute('href'))!);
        expect(url.searchParams.get('entry.123')).toBe(code);
        await card.getByLabel('券問識別碼').fill(code);
        await card.getByLabel('外部回覆編號').fill('REF-001');
        await card.getByLabel('交由人工複核').check();
        await card.getByRole('button', { name: '提交人工複核' }).click();
        await expect(card).toContainText('識別碼末六碼 ' + code.slice(-6));
        await person.reload();
        await expect(person.getByText('等待複核', { exact: true })).toBeVisible();
        await fit(person);
        await card.getByLabel('複核說明').fill('隔離測試核准');
        await card.getByRole('button', { name: '通過複核' }).click();
        await expect(card).toContainText('已發放 1 問幣');
        await card.getByRole('button', { name: '立即對帳' }).click();
        await expect(card).toContainText('帳務相符');
        await person.reload();
        await expect(person.getByRole('article', { name: title })).toContainText('已入帳 1 問幣');
        await card.getByRole('button', { name: '逐題統計與 AI 洞察' }).click();
        await card.getByText('從試算表匯入來源回覆').click();
        const rows = [
          ['外部回覆編號', '類別(甲|乙)', '滿意度', '回購意願'],
          ['REF-001', '甲', '6', '7'],
          ['REF-002', '乙', '8', '9'],
        ];
        const file = card.getByLabel('從 CSV 或 Excel 載入'),
          submit = card.getByRole('button', { name: '匯入統計' });
        const provider = card.getByLabel('匯入來源');
        for (const kind of ['ms', 'cake']) {
          await provider.selectOption(kind);
          await file.setInputFiles({
            name: 'source.csv',
            mimeType: 'text/csv',
            buffer: Buffer.from(
              'ID,Start time,Completion time,Email,Name,喜好,分數\nA1,start,end,test@example.org,Test,茶;水,7\nA2,start,end,test2@example.org,Test,水,8',
            ),
          });
          await expect(card.getByLabel('欄位用途 4')).toHaveCount(0);
          await card.getByLabel('欄位用途 6').selectOption('multi');
          await card.getByLabel('欄位用途 7').selectOption('scale');
          await card.getByRole('button', { name: '產生匯入預覽' }).click();
          await expect(card.getByLabel('貼上含標題列的資料')).toHaveValue(
            '外部回覆編號\t喜好[茶|水]\t分數\nA1\t茶|水\t7\nA2\t水\t8',
          );
        }
        await provider.selectOption('native');
        await file.setInputFiles({
          name: 'qa.csv',
          mimeType: 'text/csv',
          buffer: Buffer.from(rows.map((r) => r.join(',')).join('\n')),
        });
        const table = card.getByLabel('貼上含標題列的資料');
        const tsv = rows.map((r) => r.join('\t')).join('\n');
        await expect(table).toHaveValue(tsv);
        await submit.click();
        await expect(card).toContainText('已匯入 2 份來源回覆');
        const xml =
          '<worksheet><sheetData>' +
          rows
            .map(
              (row, i) =>
                '<row>' +
                row
                  .map(
                    (v, j) =>
                      '<c r="' +
                      String.fromCharCode(65 + j) +
                      (i + 1) +
                      '" t="inlineStr"><is><t>' +
                      v +
                      '</t></is></c>',
                  )
                  .join('') +
                '</row>',
            )
            .join('') +
          '</sheetData></worksheet>';
        await table.fill('');
        await file.setInputFiles({
          name: 'qa.xlsx',
          mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
          buffer: Buffer.from(zipSync({ 'xl/worksheets/sheet1.xml': strToU8(xml) })),
        });
        await expect(table).toHaveValue(tsv);
        await submit.click();
        await expect(card).toContainText('略過 2 份已匯入的編號');
        await expect(card.getByRole('button', { name: /核對有效/ })).toContainText('1 份');
        const all = card.getByRole('button', { name: /全部來源回覆/ });
        await expect(all).toContainText('2 份');
        await all.click();
        await expect(card.getByText('平均 7 分', { exact: true })).toBeVisible();
        await fit(page);
        await card.getByText('統計方法選擇精靈').click();
        await card.getByLabel('想回答的問題').selectOption('relate');
        await card.getByRole('button', { name: '套用建議題組' }).click();
        await expect(card).toContainText('配對樣本不足');
        await card.getByLabel('研究目的').selectOption('segment');
        await expect(card).toContainText('30 份完整作答');
        await card.getByLabel('統計問題').fill('Q2 的平均分數？');
        await card.getByRole('button', { name: '查詢結果' }).click();
        await expect(card).toContainText('Q2 · 已答 2 份，未填 0 份。平均 7 分');
        await card.getByText('樣本數與檢定力', { exact: true }).click();
        await expect(card).toContainText('每組至少 64 份');
        await card.getByLabel('目標檢定力').selectOption('0.9');
        await expect(card).toContainText('每組至少 86 份');
        await fit(page);
        await card.getByText('設定母體目標比例').click();
        await card.getByLabel('甲 目標 %').fill('60');
        await card.getByLabel('乙 目標 %').fill('40');
        await card.getByRole('button', { name: '套用目標比例' }).click();
        await expect(card).toContainText('最大差距為 10 個百分點');
        await card.getByLabel('樣本加權結果題').selectOption('2');
        await expect(card.getByRole('region', { name: '加權結果比較' })).toContainText('6.8分');
        const word = page.waitForEvent('download');
        await card.getByRole('button', { name: '可編輯 Word' }).click();
        expect((await word).suggestedFilename()).toMatch(/\.docx$/);
        await fit(page);
        const download = page.waitForEvent('download');
        await card.getByRole('button', { name: '統計 Excel' }).click();
        expect((await download).suggestedFilename()).toMatch(/\.xlsx$/);
      } finally {
        await person.close();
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
  let seen: string | null = null;
  const issue = '22222222-2222-4222-8222-222222222222';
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
    if (path.endsWith('/health'))
      return route.fulfill({
        json: {
          state: { version: 'test', fields: [], missing: 2, altered: 1, duplicates: 0 },
          log: [],
          outline: [],
          failures: 0,
        },
      });
    if (path.endsWith('/conflicts/' + issue + '/acknowledge') && request.method() === 'POST') {
      seen = new Date().toISOString();
      return route.fulfill({ json: { seen: true } });
    }
    if (path.endsWith('/conflicts'))
      return route.fulfill({
        json: {
          more: false,
          items: [
            {
              issue,
              issue_kind: 'altered',
              source_row: 3,
              seen_at: seen,
              detected_at: new Date().toISOString(),
              paid: true,
              verified: true,
              suffix: null,
            },
          ],
        },
      });
    if (path.endsWith('/reports')) return route.fulfill({ json: { items: [], more: false } });
    if (request.method() === 'GET' && path.endsWith('/external')) {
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
  await page.getByText('同步紀錄與來源檢查').click();
  await expect(page.getByText(/已改寫 1 筆 · 未找到 2 筆/)).toBeVisible();
  const incident = page.getByRole('region', { name: '來源衝突處理' });
  await expect(incident).toContainText('上次所在列 3');
  await incident.getByRole('button', { name: '標記已查看' }).click();
  await expect(incident).toContainText('已查看 ·');
  await expect(incident).toContainText('已入帳，保留既有分錄');
  await page.getByRole('button', { name: '逐題統計與 AI 洞察' }).click();
  await page.getByRole('button', { name: '啟用逐題統計' }).click();
  await expect(page.getByText('已統計 1 份 · 已核對 1 份')).toBeVisible();
  await expect(page.getByText(/等待下次自動同步/)).toHaveCount(0);
  await page.getByRole('button', { name: '產生 AI 洞察' }).click();
  await expect(page.getByText('使用模型 glm-4.7-flash · 1 份')).toBeVisible();
  await expect(page.getByRole('region', { name: 'Q1 餐點' })).toContainText('100%');
  await page.getByRole('button', { name: '歷史洞察與下載' }).click();
  await expect(page.getByText('這一頁尚無洞察。')).toBeVisible();
  await fit(page);
  page.once('dialog', (dialog) => void dialog.accept());
  await page.getByRole('button', { name: '中斷連線' }).click();
  await expect(page.getByLabel('Google 表單編輯網址')).toBeVisible();
}
