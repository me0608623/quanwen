import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';

test.skip(process.env.QW_TRUST_FIXTURES !== '1', '使用本機隔離資料庫的外送範例');
for (const width of [1366, 390]) {
  test.describe('統計驗算 ' + width, () => {
    test.use({ viewport: { width, height: 844 }, isMobile: width === 390, hasTouch: width === 390 });
    test('統計頁與固定答卷的分母、複選比率、描述統計一致', async ({ page, baseURL }) => {
      expect(baseURL).toMatch(/^http:\/\/127\.0\.0\.63:3460$/);
      await login(page, 'surveyor');
      await page.goto('/dashboard/surveys/33333333-3333-4333-8333-333333333301/stats#questions');
      const questions = page.locator('#questions');
      // Five complete cases, one partial case with a rating, one rejected submission.
      await expect(questions.getByText(/共 6 份有效答卷/)).toBeVisible();
      await expect(questions.getByText(/有效樣本少於 30 份/)).toBeVisible();
      const multiple = questions.locator('section').filter({ hasText: '您經常使用的外送平台' });
      await expect(multiple).toContainText('5 人回答 · 1 份未作答 · 作答率 83.3%');
      await expect(multiple).toContainText('適用 6 份 · 跳題 0 份 · 無效回答 0 份');
      await expect(multiple.getByRole('listitem').filter({ hasText: 'Uber Eats' })).toContainText(
        '3 人 · 60%',
      );
      await expect(multiple.getByRole('listitem').filter({ hasText: 'Lalamove' })).toContainText(
        '2 人 · 40%',
      );
      // [4,5,3,4,2,4], population SD = sqrt(8/9).
      const rating = questions.locator('section').filter({ hasText: '您對外送品質的整體滿意度' });
      await expect(rating).toContainText('6 人回答 · 0 份未作答 · 作答率 100%');
      for (const label of ['平均數3.67', '中位數4', '標準差0.94', '眾數4'])
        await expect(rating).toContainText(label);
      const advanced = page.locator('#advanced');
      await expect(advanced.getByText('385', { exact: true })).toBeVisible();
      await advanced.getByLabel('容許誤差').selectOption('10');
      await expect(advanced.getByText('97', { exact: true })).toBeVisible();
      await advanced.getByLabel('研究問題').selectOption('1');
      await expect(advanced.getByText(/兩變項獨立/)).toBeVisible();
      await advanced.getByRole('button', { name: '試算檢定力' }).click();
      await expect(advanced.getByText(/47.8%.*每組至少 64 人/)).toBeVisible();
      await advanced.getByLabel('每組人數').fill('64');
      await expect(advanced.getByText(/47.8%/)).toHaveCount(0);
      await advanced.getByText('APA 格式統計表與 95% 信賴區間', { exact: true }).click();
      const row = advanced.getByRole('row').filter({ hasText: '您對外送品質的整體滿意度' });
      for (const value of ['3.67', '1.03', '[2.58, 4.75]']) await expect(row).toContainText(value);
      for (const [label, ext] of [
        ['研究報告 Word', 'research.docx'],
        ['SPSS 資料檔', 'dataset.sav'],
        ['研究報告 PDF', 'research.pdf'],
        ['企業簡報 PPTX', 'briefing.pptx'],
      ]) {
        const pending = page.waitForEvent('download');
        await advanced.getByRole('button', { name: label }).click();
        const file = await pending;
        expect(file.suggestedFilename()).toContain(ext);
        expect(await file.failure()).toBeNull();
      }
      if (width === 1366) {
        const chart = page
          .locator('section')
          .filter({ has: page.getByRole('heading', { name: '近 30 天填答趨勢' }) })
          .locator('.recharts-wrapper');
        await expect(chart).toBeVisible();
        const rect = await chart.boundingBox();
        await chart.hover({ position: { x: Math.floor(rect!.width * 0.88), y: 60 } });
        await expect(chart.locator('.recharts-tooltip-wrapper')).toBeVisible();
        await page.setViewportSize({ width: 390, height: 844 });
        await expect
          .poll(() => page.evaluate(() => document.documentElement.scrollWidth - innerWidth))
          .toBeLessThanOrEqual(1);
        await page.setViewportSize({ width, height: 844 });
      }
      await multiple.scrollIntoViewIfNeeded();
      expect(await questions.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(1);
    });
  });
}
