import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';

test.beforeEach(async ({ page }) => {
  await login(page, 'surveyor');
  await page.goto('/dashboard/surveys/import');
});

test('跨平台題目須授權，取消不建卷，確認後儲存站內互惠草稿', async ({ page }) => {
  const writes: string[] = [];
  page.on('request', (r) => {
    if (r.method() === 'POST' && r.url().includes('/surveys/import')) writes.push(r.url());
  });
  await page.getByRole('tab', { name: '貼上題目' }).click();
  await page.getByText('載入範例').click();
  const preview = page.getByRole('button', { name: '預覽題目' });
  await expect(preview).toBeDisabled();
  const rights = page.getByLabel(/我是權利人/);
  await rights.check();
  await preview.click();
  await expect(page.getByText('預覽 · 3 題')).toBeVisible();
  await expect(page.getByText('時間 ／ 費用 ／ 舒適度')).toBeVisible();
  await page.getByText('返回修改').click();
  await expect(rights).not.toBeChecked();
  expect(writes).toHaveLength(1);
  expect(writes[0]).toContain('/import/preview?');
  await rights.check();
  await preview.click();
  await page.getByLabel(/設為站內互惠問卷/).check();
  const name = '通勤習慣 ' + Date.now();
  await page.getByLabel('草稿名稱').fill(name);
  const saved = page.waitForResponse(
    (r) => r.request().method() === 'POST' && r.url().includes('action=draft'),
  );
  await page.getByRole('button', { name: '確認建立草稿' }).click();
  const response = await saved;
  expect(response.request().postDataJSON().survey).toMatchObject({
    type: 'mutual',
    title: name,
    rewardPoints: 0,
  });
  const { data } = await response.json();
  expect(data).toMatchObject({ status: 'draft', questionsCount: 3 });
  await expect(page.getByText('匯入成功')).toBeVisible();
  await page.getByRole('button', { name: '編輯問卷' }).click();
  await expect(page).toHaveURL(new RegExp('/dashboard/surveys/' + data.id));
  await expect(page.locator('body')).toContainText(/通勤習慣|編輯問卷/);
  expect(writes).toHaveLength(3);
});

test('Google 表單略過檔案題需要確認，切換 SurveyCake 清除同意與預覽', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.getByRole('button', { name: '貼上問卷 JSON' }).click();
  await page
    .locator('textarea')
    .first()
    .fill(
      JSON.stringify({
        info: { title: '旅行規劃' },
        items: [
          {
            title: '目的地',
            questionItem: {
              question: {
                required: true,
                choiceQuestion: { type: 'RADIO', options: [{ value: '山上' }, { value: '海邊' }] },
              },
            },
          },
          { title: '附件', questionItem: { question: { fileUploadQuestion: {} } } },
        ],
      }),
    );
  await page.getByLabel(/我是權利人/).check();
  await page.getByRole('button', { name: '預覽題目' }).click();
  await expect(page.getByText(/略過第 2 項/)).toBeVisible();
  await expect(page.getByText('山上 ／ 海邊')).toBeVisible();
  const save = page.getByRole('button', { name: '確認建立草稿' });
  await expect(save).toBeDisabled();
  await page.getByLabel(/我已確認略過/).check();
  await expect(save).toBeEnabled();
  await page.getByRole('tab', { name: 'SurveyCake' }).click();
  await expect(page.getByLabel(/我是權利人/)).not.toBeChecked();
  await page.getByRole('button', { name: '貼上 JSON' }).click();
  await page
    .locator('textarea')
    .first()
    .fill(
      JSON.stringify({ title: '生活習慣', subjects: [{ type: 'TXTSHORT', text: '你的興趣', required: 1 }] }),
    );
  await page.getByLabel(/我是權利人/).check();
  await page.getByRole('button', { name: '預覽題目' }).click();
  await expect(page.getByText('你的興趣')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
});

test('從互惠入口匯入 SurveyMonkey 設計，保留題序並預選互惠', async ({ page }) => {
  await page.goto('/mutual');
  await page.getByRole('link', { name: '匯入互惠問卷' }).click();
  await page.getByRole('tab', { name: '問卷 JSON' }).click();
  const source = {
    title: '城市交通',
    pages: [
      {
        questions: [
          {
            family: 'single_choice',
            headings: [{ heading: '搭車習慣' }],
            answers: { choices: [{ text: '天天' }, { text: '偶爾' }] },
          },
          { family: 'open_ended', subtype: 'essay', headings: [{ heading: '其他意見' }] },
        ],
      },
    ],
  };
  const data = page.locator('textarea').first();
  await data.fill(JSON.stringify({ ...source, respondent_email: 'sample@example.test' }));
  await page.getByLabel(/我是權利人/).check();
  await page.getByRole('button', { name: '預覽題目' }).click();
  await expect(page.getByText(/請移除填答與受訪者資料/)).toBeVisible();
  await data.fill(JSON.stringify(source));
  await page.getByRole('button', { name: '預覽題目' }).click();
  await expect(page.getByText('天天 ／ 偶爾')).toBeVisible();
  await expect(page.getByLabel(/設為站內互惠問卷/)).toBeChecked();
});

test('切換來源、清除再復原、重新整理後必須重新授權', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 960 });
  const tab = page.getByRole('tab', { name: '貼上題目' });
  await tab.click();
  await page.getByText('載入範例').click();
  const input = page.getByLabel('問卷名稱');
  await input.fill('交通調查');
  await page.getByRole('tab', { name: 'SurveyCake' }).click();
  await tab.click();
  await expect(input).toHaveValue('交通調查');
  await page.getByRole('button', { name: '清除輸入' }).click();
  await expect(page.getByRole('textbox', { name: '問卷名稱' })).toHaveValue('');
  await page.getByRole('button', { name: '復原清除' }).click();
  await expect(input).toHaveValue('交通調查');
  await page.getByLabel(/我是權利人/).check();
  await page.getByRole('button', { name: '預覽題目' }).click();
  await expect(page.getByText(/已暫存於此分頁/)).toBeVisible();
  await page.reload();
  await page.getByRole('button', { name: '恢復預覽' }).click();
  await expect(page.getByLabel('草稿名稱')).toHaveValue('交通調查');
  await expect(page.getByLabel(/我是權利人/)).not.toBeChecked();
  const save = page.getByRole('button', { name: '確認建立草稿' });
  await expect(save).toBeDisabled();
  await page.getByLabel(/我是權利人/).check();
  await expect(save).toBeEnabled();
  await page.getByRole('button', { name: '刪除暫存' }).click();
  await page.reload();
  await expect(tab).toBeVisible();
  await expect(page.getByRole('button', { name: '恢復預覽' })).toHaveCount(0);
});
