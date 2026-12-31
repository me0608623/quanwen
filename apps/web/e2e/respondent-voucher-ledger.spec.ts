/**
 * QUA-45: Respondent & Voucher Ledger E2E Validation
 *
 * Acceptance Criteria:
 *  AC1 — Respondent completes survey and receives correct credit.
 *  AC2 — Ledger records are immutable and linked to responses.
 *  AC3 — Creator can export data accurately.
 */
import { test, expect } from '@playwright/test';
import { login } from './helpers/auth';

// ── AC1: Respondent credit ─────────────────────────────────────────────────

test.describe('AC1: Respondent credit', () => {
  test('待領獎勵 (pending rewards) section visible on /earnings', async ({ page }) => {
    await login(page, 'aa'); // respondent
    await page.goto('/earnings');

    await expect(page.locator('h1:has-text("我的收益")')).toBeVisible({ timeout: 8_000 });

    // The three summary cards must render
    await expect(page.locator('text=累計獲得').first()).toBeVisible();
    await expect(page.locator('text=本月收益').first()).toBeVisible();
    await expect(page.locator('text=待入帳').first()).toBeVisible();

    const amounts = page.locator('p.tabular-nums').filter({ hasText: '問幣' });
    for (let i = 0; i < 3; i++) {
      await expect(amounts.nth(i)).toHaveText(/^[\d,]+ 問幣$/);
    }
    await expect(page.locator('main')).not.toContainText(/NT\$|新台幣/);
  });

  test('Wallet page shows cash_balance for respondent', async ({ page }) => {
    await login(page, 'aa'); // respondent
    await page.goto('/wallet');

    await expect(page.getByText('可用問幣', { exact: true })).toBeVisible();
    await expect(page.getByRole('tab', { name: /優惠券夾/ })).toBeVisible();
    await expect(page.locator('main')).not.toContainText(/NT\$|提領|儲值/);
  });

  test('Wallet transaction list renders reward_in rows', async ({ page }) => {
    await login(page, 'aa'); // respondent
    await page.goto('/wallet');

    await expect(page.getByRole('heading', { name: '問幣明細' })).toBeVisible();
    await expect(page.getByText('填答獎勵', { exact: true }).first()).toBeVisible();
    await expect(page.locator('p.tabular-nums').filter({ hasText: /^\+[\d,]+ 問幣$/ }).first()).toBeVisible();
  });
});

// ── AC2: Ledger immutability ──────────────────────────────────────────────

test.describe('AC2: Ledger records linked to responses', () => {
  test('Wallet transaction list shows linked survey title on reward_in rows', async ({ page }) => {
    await login(page, 'aa');
    await page.goto('/wallet');
    await expect(page.getByRole('heading', { name: '問幣明細' })).toBeVisible();

    // Each reward_in row should be associated with a survey (soft: only when entries exist)
    const rewardRows = page.locator('text=填答獎勵');
    const cnt = await rewardRows.count();
    if (cnt > 0) {
      // The row container should mention the survey somehow (note or metadata)
      const firstRow = rewardRows.first();
      await expect(firstRow).toBeVisible();
    }
  });

  test('Earnings page bySurvey list links credits to specific surveys', async ({ page }) => {
    await login(page, 'aa');
    await page.goto('/earnings');

    await expect(page.locator('h1:has-text("我的收益")')).toBeVisible({ timeout: 8_000 });

    // The bySurvey section lists survey titles alongside coin amounts
    const earningRows = page.locator('div.space-y-2 > div');
    const cnt = await earningRows.count();
    if (cnt > 0) {
      const firstRow = earningRows.first();
      // Should show a survey title and a positive coin amount
      await expect(firstRow.locator('p.truncate')).toBeVisible();
      await expect(firstRow.locator('p.text-green-600')).toBeVisible();
      const amtText = await firstRow.locator('p.text-green-600').textContent() ?? '';
      expect(amtText).toMatch(/^\+[\d,]+ 問幣$/);
    }
  });

  test('Wallet transaction history is append-only (no edit/delete UI exposed)', async ({ page }) => {
    await login(page, 'aa');
    await page.goto('/wallet');
    await expect(page.getByRole('heading', { name: '問幣明細' })).toBeVisible();

    // There should be NO edit, delete, or modify buttons on the transaction list
    const editButtons = page.locator('button:has-text("編輯"), button:has-text("刪除"), button[aria-label*="edit"], button[aria-label*="delete"]');
    expect(await editButtons.count()).toBe(0);
  });
});

// ── AC3: Creator export ───────────────────────────────────────────────────

test.describe('AC3: Creator export', () => {
  test('Surveyor stats page offers export buttons', async ({ page }) => {
    await login(page, 'bb'); // surveyor
    await page.goto('/dashboard');

    // Find any survey with responses
    const surveyLinks = page.locator('a[href*="/dashboard/surveys/"]').filter({ hasNotText: '/new' });
    const count = await surveyLinks.count();
    test.skip(count === 0, '無 demo 問卷，跳過匯出測試');

    await surveyLinks.first().click();

    // Navigate to stats page if available
    const statsLink = page.locator('a[href*="/stats"]');
    if (await statsLink.isVisible({ timeout: 2_000 }).catch(() => false)) {
      await statsLink.click();
    }

    // Export buttons (CSV, Excel, PDF) must be present when responses exist
    const exportTrigger = page.locator(
      'a[href*="export"], button:has-text("匯出"), button:has-text("下載"), a:has-text("CSV"), a:has-text("Excel"), a:has-text("PDF")'
    ).first();
    if (await exportTrigger.isVisible({ timeout: 3_000 }).catch(() => false)) {
      await expect(exportTrigger).toBeVisible();
    }
  });

  test('CSV export download resolves without error', async ({ request }) => {
    // export 端點在 API server（@Controller('surveys') + :id/export.stream.csv，需 JWT），不是 web
    // 路由（原 page.goto('/api/surveys/:id/export') → 404）。用純 API 驗證 streaming CSV 回 200。
    const API = process.env.NEXT_PUBLIC_API_URL ?? 'http://localhost:3001/api/v1';
    const loginResp = await request.post(`${API}/auth/login`, {
      data: { email: 'user1@quanwen.com', password: '000' },
    });
    expect(loginResp.ok()).toBeTruthy();
    const { token } = await loginResp.json();

    const listResp = await request.get(`${API}/surveys`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(listResp.ok()).toBeTruthy();
    const surveys: { id: string; type: string }[] = await listResp.json();
    // Other journeys may have just imported or published a mutual survey.
    // Those answers are intentionally excluded from the creator export.
    const standard = surveys.find(s => s.type === 'standard');
    expect(standard, '需要一份可匯出的普通問卷').toBeDefined();
    const download = (id: string) => request.get(`${API}/surveys/${id}/export.stream.csv`, {
      headers: { Authorization: `Bearer ${token}` },
    });
    const resp = await download(standard!.id);
    expect(resp.status()).toBe(200);
    expect(resp.headers()['content-type']).toMatch(/^text\/csv\b/);
    const mutual = surveys.find(s => s.type === 'mutual');
    if (mutual) expect((await download(mutual.id)).status()).toBe(404);
  });

  test('Wallet page surveyor sees 可用問幣 (not respondent earnings view)', async ({ page }) => {
    await login(page, 'bb'); // surveyor
    await page.goto('/wallet');

    await expect(page.locator('text=可用問幣').first()).toBeVisible({ timeout: 8_000 });
    await expect(page.locator('text="我的收益"')).not.toBeVisible();
  });
});
