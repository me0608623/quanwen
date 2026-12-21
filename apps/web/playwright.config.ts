import { defineConfig, devices } from '@playwright/test';

/**
 * Phase C：Playwright 設定。
 *
 * 假設：
 * - Web dev server on http://localhost:3000 (apps/web)
 * - API dev server on http://localhost:3001 (apps/api，自動 seed aa/bb/cc 帳號)
 *
 * 跑法：
 *   pnpm --filter web test:e2e            # 全部
 *   pnpm --filter web test:e2e smoke      # 只跑 smoke
 *   pnpm --filter web test:e2e --headed   # 看到瀏覽器
 */
const guarded = process.env.QW_TRUST_FIXTURES === '1';
export default defineConfig({
  ...(guarded && {timeout:60000, expect:{timeout:12000}}),
  testDir: './e2e',
  fullyParallel: false, // demo 共用同個 DB，串行避免互卡
  forbidOnly: !!process.env.CI,
  // 斷言已對齊中文化 UI，且 web 改用 production build（next start，無首次編譯延遲）。
  // CI retries: 1 吸收完整串行跑後段偶發的導航 timeout（server 劣化偽失敗）。
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: process.env.CI
    ? [['github'], ['html', { outputFolder: 'playwright-report', open: 'never' }]]
    : 'list',
  use: {
    baseURL: process.env.WEB_URL ?? 'http://localhost:3000',
    ...(guarded && process.env.QW_SYSTEM_CHROME === '1' ? {channel:'chrome'} : {}),
    trace: 'on-first-retry',
    screenshot: 'only-on-failure',
    video: guarded ? 'off' : 'retain-on-failure',
    actionTimeout: 10_000,
    // 讓所有 context 初始就帶有歡迎 modal 已讀 flag，
    // 避免 WelcomeModal overlay 攔截任何測試的點擊事件。
    storageState: {
      cookies: [],
      origins: [
        {
          origin: process.env.WEB_URL ?? 'http://localhost:3000',
          localStorage: [{ name: 'quanwen_welcome_seen', value: '1' }],
        },
      ],
    },
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],

  webServer: guarded ? [
    {
      command: 'node ../api/dist/main.js', url:'http://127.0.0.63:3461/health',
      reuseExistingServer:false, timeout:120000,
      env:{ NODE_ENV:'test', PORT:'3461', USE_PG_MEM:'true', QUANWEN_PREVIEW:'',
        DATABASE_URL:'postgres://127.0.0.1:1/disabled', JWT_SECRET:'isolated-tests-use-a-disposable-jwt-key',
        ZAI_API_KEY:'', CLOUDFLARE_AI_API_TOKEN:'', OPENROUTER_API_KEY:'', NVIDIA_API_KEY:'',
        REDIS_URL:'', SMTP_HOST:'', RESEND_API_KEY:'' },
    },
    {
      command:'pnpm exec next start -p 3460 -H 127.0.0.63',url:'http://127.0.0.63:3460',
      reuseExistingServer:false,timeout:120000,
    },
  ] : process.env.CI
    ? [
        {
          // CI 用 build 產物啟動（job 已跑 pnpm --filter api build）。
          // 不能用 `dev`(nest start --watch)：nest-cli deleteOutDir 會先刪掉 build 的 dist
          // 再重編，race 導致 node dist/main MODULE_NOT_FOUND → webServer timeout。
          command: 'pnpm --filter api start',
          // health 在根路徑 /health（main.ts setGlobalPrefix exclude: ['health','ready']）；
          // 用 /api/v1/health 會 404 → Playwright 永遠等不到 ready → webServer timeout。
          url: 'http://localhost:3001/health',
          reuseExistingServer: false,
          timeout: 120_000,
        },
        {
          // 用 production build（next start）跑 web：消除 next dev 首次路由編譯造成的
          // waitForURL 'load' 事件不穩 → 大量 timeout。CI job 在此前已跑 pnpm --filter web build。
          command: 'pnpm --filter web start',
          url: 'http://localhost:3000',
          reuseExistingServer: false,
          timeout: 120_000,
        },
      ]
    : undefined,
});
