// Run against the isolated member fixture only. Never visit an actual issuer.
const fs = require('node:fs'),
  assert = require('node:assert/strict');
const { chromium, expect } = require(process.cwd() + '/apps/web/node_modules/@playwright/test');
const { createHmac } = require('node:crypto');
const dir = process.env.QW_MAIL_TEST_DIR;
const owner = JSON.parse(fs.readFileSync(dir + '/isolated-staff.json'));
const buyer = JSON.parse(fs.readFileSync(dir + '/voucher-member.json'));
const site = 'http://localhost:3001';
const sample = {
  lot: 'sample-001',
  title: '生活購物禮券',
  issuer: '測試發行方',
  cost: 40,
  face: 50,
  terms: '僅供隔離驗收，限指定通路使用。消費前請洽客服確認退換方式。',
  surveys: [buyer.survey],
  tickets: [{ url: 'https://issuer.invalid/t/fixture', ref: 'test-001' }],
};
function otp() {
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(Date.now() / 30000)));
  const h = createHmac('sha1', Buffer.from(owner.seed, 'hex')).update(counter).digest();
  return String((h.readUInt32BE(h[19] & 15) & 0x7fffffff) % 1000000).padStart(6, '0');
}
(async () => {
  const browser = await chromium.launch({ headless: true });
  try {
    const errors = [];
    async function login({ email, password }, role, width) {
      const page = await browser.newPage({ viewport: { width, height: 900 } });
      page.setDefaultTimeout(10000);
      page.on('pageerror', () => errors.push('page'));
      page.on('response', (r) => {
        if (r.status() >= 400) console.log(r.status(), new URL(r.url()).pathname);
      });
      await page.route('**/*', (r) =>
        new URL(r.request().url()).origin === site ? r.continue() : r.abort(),
      );
      const response = await page.request.post(site + '/api/v1/members/login', {
        data: { email, password, role },
        headers: { origin: site },
      });
      assert.ok(response.ok(), 'login ' + response.status());
      return page;
    }
    const staff = await login(owner, 'surveyor', 1280);
    await staff.goto(site + '/operations');
    await staff.locator('[name=otp]').fill(otp());
    await staff.locator('form button').first().click();
    const click = (p, name) => p.getByRole('button', { name, exact: true }).click();
    await click(staff, '讀取庫存');
    await staff.locator('[name=stock]').setInputFiles({
      name: 'sample.json',
      mimeType: 'application/json',
      buffer: Buffer.from(JSON.stringify(sample)),
    });
    await staff.locator('input[type=checkbox]').first().check();
    await click(staff, '加密入庫');
    await expect(staff.getByText(/sample-001.*已下架/)).toBeVisible();
    const page = await login(buyer, 'respondent', 390);
    await page.goto(site + '/center#vouchers');
    await expect(page.getByText(/目前沒有可兌換/)).toBeVisible();
    staff.once('dialog', (d) => d.accept());
    await click(staff, '核准上架');
    await expect(staff.getByText(/sample-001.*已上架/)).toBeVisible();
    await click(page, '更新禮券紀錄');
    await click(page, '使用 40 問幣兌換');
    await click(page, '取消');
    await click(page, '使用 40 問幣兌換');
    const fits = async () =>
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth));
    await fits();
    await click(page, '確認兌換');
    await expect(page.getByText('我的電子禮券', { exact: true })).toBeVisible();
    await expect(page.getByText('20 問幣', { exact: true })).toBeVisible();
    await fits();
    await page.setViewportSize({ width: 1280, height: 960 });
    await page.reload();
    await expect(page.getByText('我的電子禮券', { exact: true })).toBeVisible();
    await fits();
    await click(staff, '讀取庫存');
    await expect(staff.getByText(/已領 1.*剩餘面額/)).toBeVisible();
    await click(staff, '暫停此批兌換');
    await expect(staff.getByText(/sample-001.*已下架/)).toBeVisible();
    await page.route('https://issuer.invalid/**', (r) =>
      r.fulfill({ body: 'Test issuer', contentType: 'text/plain' }),
    );
    await click(page, '開啟官方票券 ↗');
    await page.waitForURL(sample.tickets[0].url);
    assert.equal(await page.evaluate(() => document.referrer), '');
    await staff.getByText(/已發放明細與退幣/).click();
    await staff.locator('[name=caseRef]').fill('VOID-0001');
    staff.once('dialog', (d) => d.accept());
    await click(staff, '確認作廢並退幣');
    await expect(staff.getByText('已作廢退幣', { exact: true })).toBeVisible();
    await page.goto(site + '/center#vouchers');
    await expect(page.getByText('60 問幣', { exact: true })).toBeVisible();
    await expect(page.getByText(/作廢，退回 40/)).toBeVisible();
    await expect(page.getByRole('button', { name: /開啟官方票券/ })).toHaveCount(0);
    assert.deepEqual(errors, []);
    console.log(
      'PASS isolated staff MFA, import and release, mobile cancel and claim, balance, desktop recovery, pause, no-referrer issuer and void refund',
    );
  } finally {
    await browser.close();
  }
})().catch((e) => {
  console.error(e.message.slice(0, 500));
  process.exitCode = 1;
});
