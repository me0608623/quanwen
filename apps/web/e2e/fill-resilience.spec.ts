import { expect, test } from '@playwright/test';

// Only isolated local seeds. Dropping the network response must not resend the POST.
const survey = '/s/33333333-3333-4333-8333-333333333303';
for (const width of [1366,390]) {
  test.describe('草稿與收件 ' + width, () => {
    test.use({viewport:{width,height:860},hasTouch:width===390,isMobile:width===390});
    test('舊分頁不得無聲覆寫另一份草稿',async ({page,context,baseURL},testInfo)=>{
      test.skip(!/^http:\/\/(localhost|127\.0\.0\.\d+):/.test(baseURL ?? ''),'只允許本機測試站');
      await page.goto(survey);
      await expect(page.getByText(/作答後自動儲存/)).toBeVisible();
      const other = await context.newPage();
      await other.goto(survey);
      await expect(other.getByText(/作答後自動儲存/)).toBeVisible();
      await page.getByText('記錄運動',{exact:true}).click();
      await expect(page.getByText(/草稿已同步至雲端/)).toBeVisible();
      await expect(other.getByRole('button',{name:'檢查最新進度'})).toBeVisible();
      await other.getByText('追蹤飲食',{exact:true}).click();
      await expect(other.getByRole('heading',{name:'其他分頁或裝置已更新草稿'})).toBeVisible();
      await expect(other.getByText('已答 1 / 2 題',{exact:true})).toHaveCount(2);
      await other.screenshot({path:testInfo.outputPath('conflict-'+width+'.png'),animations:'disabled',fullPage:true});
      await other.getByRole('button',{name:'使用雲端版本'}).click();
      await expect(other.getByRole('radio',{name:'記錄運動'})).toBeChecked();
      await expect(other.getByRole('radio',{name:'追蹤飲食'})).not.toBeChecked();
    });
    test('離線關閉、重開續答、遺失交卷回應',async ({page,context,baseURL})=>{
      test.skip(!/^http:\/\/(localhost|127\.0\.0\.\d+):/.test(baseURL ?? ''),'只允許本機測試站');
      await page.goto(survey);
      await expect(page.getByText(/作答後自動儲存/)).toBeVisible();
      const other = await context.newPage();
      await context.setOffline(true);
      await page.getByText('記錄運動',{exact:true}).click();
      await expect(page.getByText(/尚未同步至雲端/)).toBeVisible();
      await page.close();
      await context.setOffline(false);
      await other.goto(survey);
      await other.getByRole('button',{name:'繼續填答',exact:true}).click();
      await expect(other.getByRole('radio',{name:'記錄運動'})).toBeChecked();
      await expect(other.getByText(/草稿已同步至雲端/)).toBeVisible();
      let posts=0;
      let receipts=0;
      other.on('request',r=>{if (r.url().endsWith('/receipt')) receipts++;});
      await other.route('**/api/v1/public/tasks/*/submit',async route=>{
        posts++;
        const result = await route.fetch();
        expect(result.status()).toBe(201);
        await route.abort('failed');
      });
      await other.getByRole('button',{name:'送出填答'}).click();
      await expect(other.getByRole('heading',{name:'這份問卷你已經填過了'})).toBeVisible();
      await other.reload();
      await expect(other.getByRole('heading',{name:'這份問卷你已經填過了'})).toBeVisible();
      expect(posts).toBe(1);
      expect(receipts).toBe(1);
    });
  });
}
