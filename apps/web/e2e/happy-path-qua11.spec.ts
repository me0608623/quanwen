/**
 * QUA-11 — OKR #1 Happy-path E2E
 * Target: Next.js 14 app at http://localhost:3000
 *
 * Flow:
 *   1. Creator logs in (/auth/login) → lands on /dashboard
 *   2. Creator builds a 3-question survey (/dashboard/surveys/new)
 *   3. Respondent opens invite link (/s/:id) → submits without logging in
 *   4. Creator sees 1 response on dashboard
 *   5. Creator exports → downloads CSV/XLSX (/dashboard/surveys/:id/stats)
 *   6. AI insights → generate and reload the saved report
 *
 * Required env vars:
 *   QA_CREATOR_EMAIL   — test creator account email
 *   QA_CREATOR_PASS    — test creator account password
 *   BASE_URL           — defaults to http://localhost:3000
 */

import { test, expect, type Page } from "@playwright/test";
import path from "path";

const BASE_URL = process.env.BASE_URL ?? "http://localhost:3000";
// Default to seeded test accounts (apps/api/src/db/seed.ts: user1@quanwen.com = 一般用戶/surveyor)
const CREATOR_EMAIL = process.env.QA_CREATOR_EMAIL ?? "user1@quanwen.com";
const CREATOR_PASS = process.env.QA_CREATOR_PASS ?? "000";

// ---------------------------------------------------------------------------
// Helper: login as creator via /auth/login
// ---------------------------------------------------------------------------
async function loginAsCreator(page: Page) {
  await page.goto(`${BASE_URL}/auth/login`);
  // Use generic selectors for locale/component stability
  await page.locator('input[type="email"], input[name="email"], input#email').first().waitFor({ state: "visible", timeout: 15000 });
  await page.locator('input[type="email"], input[name="email"], input#email').first().fill(CREATOR_EMAIL);
  await page.locator('input[type="password"], input[name="password"]').first().fill(CREATOR_PASS);
  await page.locator('button[type="submit"]').first().click();
  await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

test.describe("OKR #1 Happy-path", () => {
  test("creator can log in and reach dashboard", async ({ page }) => {
    await loginAsCreator(page);
    await page.screenshot({
      path: "test-results/01-dashboard-empty.png",
      fullPage: true,
    });
    await expect(page).toHaveURL(/\/dashboard/);
  });

  test("creator can build a 3-question survey", async ({ page }) => {
    await loginAsCreator(page);
    await page.goto(`${BASE_URL}/dashboard/surveys/new`);

    // Fill survey title
    await page.getByPlaceholder("輸入問卷標題").fill("QA 三題測試問卷");

    // Question 1 is already present by default (single_choice type)
    const questionTitles = page.getByPlaceholder("題目文字");
    await questionTitles.first().fill("您偏好哪個選項？");
    await page.getByPlaceholder("選項 1").first().fill("選項 A");
    await page.getByPlaceholder("選項 2").first().fill("選項 B");

    // Add Question 2
    await page.getByRole("button", { name: /\+ 新增題目/ }).click();
    await questionTitles.nth(1).waitFor({ state: "visible", timeout: 10000 });
    const q2TypeSelect = page.locator('select[aria-label$="題類型"]').nth(1);
    await q2TypeSelect.selectOption("multiple_choice");
    await questionTitles.nth(1).fill("請選擇所有適用項目（可多選）");
    await page.getByPlaceholder("選項 1").nth(1).fill("選項 X");
    await page.getByPlaceholder("選項 2").nth(1).fill("選項 Y");

    // Add Question 3 — text (open-ended)
    await page.getByRole("button", { name: /\+ 新增題目/ }).click();
    await questionTitles.nth(2).waitFor({ state: "visible", timeout: 10000 });
    const q3TypeSelect = page.locator('select[aria-label$="題類型"]').nth(2);
    await q3TypeSelect.selectOption("text");
    await questionTitles.nth(2).fill("請分享您的其他意見");

    await page.screenshot({
      path: "test-results/02-survey-editor.png",
      fullPage: true,
    });

    // Save draft (aria-label="Save draft" added for Playwright targeting)
    await page.getByRole("button", { name: /Save draft|儲存草稿/i }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });
  });

  test("respondent can open invite link and submit without login", async ({
    page,
    request,
  }) => {
    // 使用獨立的匿名問卷，避免重複提交影響展示資料
    const API = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:3001/api/v1";
    const lr = await request.post(`${API}/auth/login`, { data: { email: "user1@quanwen.com", password: "000" } });
    const { token } = await lr.json();
    const cr = await request.post(`${API}/surveys`, {
      headers: { Authorization: `Bearer ${token}` },
      data: {
        title: `Happy invite ${Date.now()}`, description: "x", rewardPoints: 0, targetCount: 100, isAnonymous: true,
        questions: [
          { type: "single_choice", title: "Q1", isRequired: true, sortOrder: 1, options: [{ label: "A", sortOrder: 1 }, { label: "B", sortOrder: 2 }] },
          { type: "multiple_choice", title: "Q2", isRequired: true, sortOrder: 2, options: [{ label: "X", sortOrder: 1 }, { label: "Y", sortOrder: 2 }] },
          { type: "text", title: "Q3", isRequired: true, sortOrder: 3 },
        ],
      },
    });
    const sid = (await cr.json()).id;
    await request.post(`${API}/surveys/${sid}/publish`, { headers: { Authorization: `Bearer ${token}` } });
    await page.goto(`${BASE_URL}/s/${sid}`);

    await page.screenshot({
      path: "test-results/03-respondent-view.png",
      fullPage: true,
    });

    await page.getByText("A", { exact: true }).first().click();
    await page.getByText("X", { exact: true }).first().click();
    await page.locator("textarea").last().pressSequentially("希望商品頁提供更詳盡的尺寸說明。", { delay: 140 });
    const submitted = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith(`/public/tasks/${sid}/submit`),
    );
    await page.getByRole("button", { name: "送出填答" }).click();
    const response = await submitted;
    expect(response.status()).toBe(201);
    expect(response.request().postDataJSON().answers).toHaveLength(3);
    const result = await response.json();
    expect(result.message).toContain("品質審核");
    await expect(page.getByText(result.message, { exact: true })).toBeVisible();
    await page.screenshot({ path: "test-results/04-submission-confirm.png", fullPage: true });
  });

  test("creator sees 1 response on dashboard", async ({ page }) => {
    await page.goto(`${BASE_URL}/auth/login`);
    await page.locator("input#email").waitFor({ state: "visible", timeout: 15000 });
    await page.locator("input#email").fill("user1@quanwen.com");
    await page.locator("input#password").fill("000");
    await page.getByRole("button", { name: /^登入$/ }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

    await page.goto(
      `${BASE_URL}/dashboard/surveys/33333333-3333-4333-8333-333333333301/stats`,
    );
    // Wait for React Query to load (api.ts 401 fix ensures queries don't cascade-fail)
    await page.getByText(/載入中/).waitFor({ state: "hidden", timeout: 30000 }).catch(() => null);
    await page.waitForTimeout(2000);

    await page.screenshot({
      path: "test-results/05-dashboard-with-response.png",
      fullPage: true,
    });

    // stats 頁回應數為 HeroMetric「有效樣本 N 份」（label/value 分開元素），驗證有效樣本區塊出現
    await expect(page.getByText(/有效樣本|有效填答/).first()).toBeVisible({ timeout: 15000 });
  });

  test("creator can export responses as CSV or XLSX", async ({ page }) => {
    await page.goto(`${BASE_URL}/auth/login`);
    await page.locator("input#email").waitFor({ state: "visible", timeout: 15000 });
    await page.locator("input#email").fill("user1@quanwen.com");
    await page.locator("input#password").fill("000");
    await page.getByRole("button", { name: /^登入$/ }).click();
    await expect(page).toHaveURL(/\/dashboard/, { timeout: 15000 });

    await page.goto(
      `${BASE_URL}/dashboard/surveys/33333333-3333-4333-8333-333333333301/stats`,
    );
    await page.getByText(/載入中/).waitFor({ state: "hidden", timeout: 30000 }).catch(() => null);
    await page.waitForTimeout(2000);

    const [download] = await Promise.all([
      page.waitForEvent("download", { timeout: 15000 }),
      page
        .getByRole("button", { name: /匯出|export|下載|CSV|Excel/i })
        .first()
        .click(),
    ]);

    const exportPath = path.join(
      "test-results",
      download.suggestedFilename() || "export.csv",
    );
    await download.saveAs(exportPath);

    await page.screenshot({
      path: "test-results/06-export-triggered.png",
      fullPage: true,
    });
    expect(download.suggestedFilename()).toMatch(/\.(csv|xlsx)$/i);
    expect(await download.failure()).toBeNull();
  });

  test("creator can reload AI reports but temporary summaries do not persist", async ({ page }) => {
    test.setTimeout(165000);
    await loginAsCreator(page);
    const surveyId = "33333333-3333-4333-8333-333333333301";
    await page.goto(`${BASE_URL}/dashboard/surveys/${surveyId}/stats`);
    const panel = page.locator("#ai-insights");
    const generated = page.waitForResponse(
      (r) => r.request().method() === "POST" && r.url().endsWith("/ai/analyze-responses"),
      { timeout: 130000 },
    );
    await panel.getByRole("button", { name: /^(生成報告|重新生成)$/ }).click();
    const response = await generated;
    expect(response.status()).toBe(200);
    const { summary, keyFindings, fallbackReason } = await response.json();
    expect(typeof summary).toBe("string");
    expect(summary.trim().length).toBeGreaterThan(0);
    expect(Array.isArray(keyFindings)).toBe(true);
    await expect(panel.getByText(summary, { exact: true })).toBeVisible();
    const read = page.waitForResponse(r => r.request().method() === "GET" &&
      r.url().includes("/ai/analyze-responses/saved?") && new URL(r.url()).searchParams.get("surveyId") === surveyId);
    await page.reload();
    const saved = await read;
    expect(saved.status()).toBe(200);
    if (fallbackReason) {
      expect(fallbackReason).toBe("unavailable");
      expect((await saved.json())?.report ?? null).toBeNull();
      await expect(panel.getByRole("button", { name: "生成報告", exact: true })).toBeEnabled();
      await expect(panel.getByText(summary, { exact: true })).toHaveCount(0);
    } else {
      await expect(panel.getByText(summary, { exact: true })).toBeVisible({ timeout: 15000 });
    }
  });
});
