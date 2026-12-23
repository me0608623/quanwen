import { createHash } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, writeFileSync, statSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const branch = 'codex/repair-local-surveys';
const root = fileURLToPath(new URL('../', import.meta.url));
const receipt = 'apps/web/preview-tested.sha256';
process.chdir(root);

// Vercel may not have .git. Hash the actual application inputs, including new source files.
export function fingerprint() {
  const hash = createHash('sha256');
  function visit(file) {
    if (statSync(file).isDirectory()) {
      for (const name of readdirSync(file).sort()) {
        if (
          file + '/' + name !== 'apps/web/public/proof-ocr' &&
          !['node_modules', 'dist', '.DS_Store', 'coverage'].includes(name) &&
          !name.endsWith('.tsbuildinfo')
        ) {
          visit(file + '/' + name);
        }
      }
    } else {
      hash.update(file + '\0').update(createHash('sha256').update(readFileSync(file)).digest());
    }
  }
  for (const file of [
    'package.json',
    'pnpm-workspace.yaml',
    'pnpm-lock.yaml',
    'scripts/preview-gate.mjs',
    'apps/web/vercel.json',
    'apps/web/next.config.js',
    'apps/web/next.config.mjs',
    'apps/web/playwright.config.ts',
    'apps/web/e2e',
    'apps/web/public',
    'apps/web/scripts',
    'apps/api/Dockerfile',
    'apps/api/nest-cli.json',
    'apps/api/tsconfig.build.json',
    'apps/api/vitest.config.ts',
    'apps/web/vitest.config.ts',
    'apps/web/postcss.config.js',
    'apps/web/postcss.config.mjs',
    'apps/web/tailwind.config.ts',
    'apps/api/scripts',
    'apps/api/assets',
    'packages',
    ...['api', 'web'].flatMap((app) =>
      ['package.json', 'tsconfig.json', 'src'].map((part) => 'apps/' + app + '/' + part),
    ),
  ])
    visit(file);
  return hash.digest('hex');
}
export function verify(actual, approved) {
  if (!/^[0-9a-f]{64}$/.test(actual) || approved.trim() !== actual)
    throw new Error('預覽程式已變動或尚未驗收，請在乾淨的本機測試環境執行 pnpm preview:qualify');
}
function command(bin, args, extra = {}) {
  const child = spawnSync(bin, args, {
    stdio: 'inherit',
    env: { ...process.env, ...extra },
  });
  if (child.status !== 0) throw new Error('預覽驗收未通過 ' + args.join(' '));
}
function run(mode) {
  if (
    mode === 'vercel' &&
    (process.env.VERCEL_ENV !== 'preview' || process.env.VERCEL_GIT_COMMIT_REF !== branch)
  )
    return;
  const before = fingerprint();
  if (mode !== 'qualify') verify(before, readFileSync(receipt, 'utf8'));
  if (mode === 'vercel' || mode === 'check') return;
  if (!['qualify', 'ci'].includes(mode)) throw new Error('Invalid gate');
  if (
    process.env.DATABASE_URL ||
    process.env.RENDER ||
    process.env.VERCEL ||
    process.env.QUANWEN_PREVIEW ||
    ['.env', 'apps/web/.env.local', 'apps/api/.env', 'apps/web/.env.production'].some((f) => existsSync(f))
  ) {
    throw new Error('請使用未連線外部資料庫、無 .env 的隔離工作目錄');
  }
  command(process.execPath, ['--test', 'apps/api/scripts/offsite-index.test.cjs']);
  const test = (app, files) =>
    command('pnpm', [
      '--filter',
      app,
      'exec',
      'vitest',
      'run',
      '--maxWorkers=2',
      '--hookTimeout=120000',
      '--testTimeout=90000',
      ...files.split(' '),
    ]);
  test(
    'api',
    'responses/business.integration responses/pilot.integration publish-direct.integration update-survey-pipe.integration remove-lottery-evidence.integration wallet/guarantee.integration wallet/lottery-pool.integration admin/reward-recovery.integration external-rewards.integration deployment.acceptance common/health.controller.test admin/runtime-health.integration wallet/settlement.integration db/preview-rewards.integration ai-insights.quote-evidence ai-audit/zai.client.test statistics-golden analytics/stats-math analytics/research-math analytics/scale-reliability analytics/scale-settings analytics/segmentation-choice analytics/question-scope responses/quality-distribution responses/export-accuracy ai/free-routing.test ai-insights.service.test ai-report-store.service.integration ai/ai.controller.test report-lease.integration admin-audit.service.integration ai-audit/prompts.test ai-audit/schemas.test ai-audit/review-question.test survey-models.integration preview-postgres.integration preview-monitor.integration straight-line admin-mutual.integration mutual.integration quality-audit quality-verdict editor-skip fill-draft.integration audit-queue.integration submit-response.integration appeals.integration wallet-reward.integration reconciliation.integration coupons.service.integration point-shop.integration proof-image calibration',
  );
  test(
    'web',
    'surveys/new/page.test survey-editor-shell.test statistics-golden stats/page.test ai-report-export.test report-progress.test import-chunks.test cross-tab-panel question-progress use-insight-models survey-model-selection quality-breakdown-detail surveyjs-adapter skip-logic matrix-answer fill-sync preview-route admin/mutual admin/responses admin/operations/health proof-editor calibration',
  );
  const web = 'http://127.0.0.63:3460';
  const api = 'http://127.0.0.63:3461/api/v1';
  command('pnpm', ['--filter', 'api', 'build']);
  command('pnpm', ['--filter', 'web', 'build'], { NEXT_PUBLIC_API_URL: api });
  command(
    'pnpm',
    [
      '--filter',
      'web',
      'exec',
      'playwright',
      'test',
      '--reporter=list',
      '--retries=0',
      'statistics-golden',
      'fill-resilience',
      'lifecycle.spec',
      'mutual-journey',
      'paper-navigation',
      'response-mobile',
      'survey-skip',
      'trust-local',
      'external-rewards',
      'proof-upload',
    ],
    {
      QW_TRUST_FIXTURES: '1',
      WEB_URL: web,
      NEXT_PUBLIC_API_URL: api,
    },
  );
  verify(fingerprint(), before);
  if (mode === 'qualify') writeFileSync(receipt, before + '\n');
  console.log('通過預覽驗收', before);
}
if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) run(process.argv[2]);
