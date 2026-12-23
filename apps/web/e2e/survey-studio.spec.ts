import { expect, test, type Page } from '@playwright/test';
import { login } from './helpers/auth';

const kinds = ['single_choice', 'multiple_choice', 'dropdown', 'yes_no', 'short', 'text',
  'numeric', 'date', 'time', 'rating', 'matrix', 'matrix_multi', 'encrypted'];
const button = (page: Page, name: string) => page.getByRole('button', { name, exact: true });

test('手機編輯與跳題導覽，發布後完整填答十三種題型', async ({ page, browser }) => {
  test.setTimeout(360000);
  await page.setViewportSize({ width: 390, height: 844 });
  await login(page, 'bb');
  await page.goto('/dashboard/surveys/new');
  await page.getByPlaceholder('輸入問卷標題').fill('服務問卷 ' + Date.now());
  await page.getByText('前往題目編輯 ↓').click();
  for (const [i, kind] of kinds.entries()) {
    if (i) await button(page, '+ 新增題目').click();
    const card = page.locator('#question-' + i);
    await card.getByLabel('第 ' + (i + 1) + ' 題類型').selectOption(kind);
    await card.getByPlaceholder('題目文字', { exact: true }).fill('測試項目 ' + (i + 1));
    if (i < 3) {
      await card.getByPlaceholder('選項 1', { exact: true }).fill('甲' + i);
      await card.getByPlaceholder('選項 2', { exact: true }).fill('乙' + i);
    }
    if (kind.startsWith('matrix')) await card.getByPlaceholder('陳述 1').fill('體驗');
  }
  await button(page, '題目').click();
  await page.getByRole('navigation', { name: '題目導覽' }).getByRole('button', { name: /^Q1 / }).click();
  await button(page, '邏輯').first().click();
  await button(page, '+ 新增跳題規則').click();
  await page.getByLabel('跳題條件:選項').selectOption({ label: '乙0' });
  await page.getByLabel('跳題目標:題目').selectOption('3');
  await button(page, '流程').click();
  await page.getByRole('button', { name: /乙0 → Q4/ }).click();
  await expect(page.locator('#question-3')).toBeFocused();
  await button(page, '預覽').click();
  await expect(page.getByRole('heading', { name: '即時預覽' })).toBeVisible();
  await button(page, '編輯').click();
  await button(page, '儲存草稿').click();
  await page.waitForURL(/\/dashboard\/surveys\/(?!new)[^/]+$/);
  const id = page.url().split('/').pop();
  await button(page, '開啟題目與設定面板').click();
  await button(page, '流程').click();
  await page.getByRole('button', { name: /乙0 → Q4/ }).click();
  await expect(page.getByLabel('第 4 題類型')).toHaveValue('yes_no');
  await button(page, '發布').first().click();
  await button(page, '確認發布').click();
  await expect(page.getByText('確認發布問卷')).toBeHidden();
  const guest = await browser.newPage({ viewport: { width: 390, height: 844 } });
  await guest.goto('/s/' + id);
  // The document can fit the viewport while the last matrix column is clipped inside its card.
  await guest.setViewportSize({ width: 1440, height: 900 });
  const matrix = guest.locator('.surveyjs-wrapper .sd-question').filter({ hasText: '測試項目 12' });
  const lastChoice = matrix.locator('td').filter({ has: guest.locator('input[type=checkbox]') }).last();
  await expect(lastChoice).toBeVisible();
  await expect.poll(async () => {
    const card = await matrix.boundingBox();
    const choice = await lastChoice.boundingBox();
    return Boolean(card && choice && choice.x + choice.width <= card.x + card.width + 1);
  }).toBe(true);
  await guest.setViewportSize({ width: 390, height: 844 });
  await answerAll(guest);
  await guest.close();
});

async function answerAll(guest: Page) {
  const fields = guest.locator('.surveyjs-wrapper .sd-question').filter({ hasText: '測試項目' });
  await expect(fields).toHaveCount(13);
  await guest.getByText('甲0', { exact: true }).click();
  await expect(guest.getByRole('radio', { name: '甲0' })).toBeChecked();
  await guest.getByText('甲1', { exact: true }).click();
  await guest.getByText('乙1', { exact: true }).click();
  // SurveyJS dismisses its popup on scroll. Finish scrolling the question
  // into view before tapping, rather than scrolling during the opening click.
  const dropdown = fields.nth(2).locator('.sd-dropdown').first();
  await dropdown.scrollIntoViewIfNeeded();
  await expect(dropdown).toBeInViewport({ ratio: 1 });
  await dropdown.click();
  await expect(dropdown.getByRole('combobox')).toHaveAttribute('aria-expanded', 'true');
  await guest.getByText('乙2', { exact: true }).filter({ visible: true }).click();
  const progress = guest.getByRole('progressbar', { name: '目前可見題目的填答進度' });
  await expect(progress).toHaveAttribute('aria-valuemax', '13');
  await expect(progress).toHaveAttribute('aria-valuenow', '3');
  await fields.nth(3).getByText('是', { exact: true }).click();
  for (const [i, value] of [[4, '紅茶'], [5, '希望增加座位'], [6, '7'], [7, '2026-10-09'], [8, '11:30'], [12, '測試代號A']] as const) {
    const input = fields.nth(i).locator('input,textarea').first();
    await input.fill(value);
    await input.blur();
  }
  const rating = fields.nth(9);
  await rating.locator('label').filter({ has: guest.locator('input[value="4"]') }).click();
  await expect(rating.getByRole('radio', { name: '4', exact: true })).toBeChecked();
  await fields.nth(10).locator('label').filter({has:guest.locator('input[type=radio]')}).first().click();
  const cells = fields.nth(11).locator('label').filter({ has: guest.locator('input[type=checkbox]') });
  await cells.first().click();
  await cells.nth(1).click();
  await expect(progress).toHaveAttribute('aria-valuenow', '13');
  await expect(guest.getByText('已答 13 / 13 題', { exact: true })).toBeVisible();
  const done = guest.waitForResponse(r => r.url().endsWith('/submit') && r.request().method() === 'POST');
  await button(guest, '送出填答').click();
  const result = await done;
  expect(result.status()).toBe(201);
  const answers = result.request().postDataJSON().answers;
  expect(answers).toHaveLength(13);
  expect(answers[0].selectedOptionIds).toHaveLength(1);
  expect(answers[1].selectedOptionIds).toHaveLength(2);
  expect(answers[2].selectedOptionIds).toHaveLength(1);
  expect(answers[3].selectedOptionIds).toEqual(['yes']);
  expect(answers.slice(4,9).map((a: {textAnswer:string}) => a.textAnswer)).toEqual(['紅茶','希望增加座位','7','2026-10-09','11:30']);
  expect(answers[9].ratingValue).toBe(4);
  expect(JSON.parse(answers[10].textAnswer)).toHaveProperty('體驗');
  expect(Object.values(JSON.parse(answers[11].textAnswer)['體驗']).filter(Boolean)).toHaveLength(2);
  expect(answers[12].textAnswer).toBe('測試代號A');
  await expect(guest.getByText(/填答已記錄|填答已送出|感謝您的填答/).first()).toBeVisible();
}
