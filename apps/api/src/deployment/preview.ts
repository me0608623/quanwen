// Dedicated Render entry point. An incomplete test configuration must fail closed.
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

if (process.env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
    process.env.DATABASE_URL || process.env.REDIS_URL || process.env.SMTP_HOST) {
  throw new Error('Expected an isolated survey preview without external storage or mail');
}
const persistent = Object.keys(process.env).some(key => key.startsWith('QW_TEST_'));
if (persistent && (!/^[a-f0-9]{64}$/.test(process.env.QW_TEST_PII_KEY ?? '') ||
    (process.env.QW_TEST_JWT_SECRET?.length ?? 0) < 48)) throw new Error('Missing isolated preview keys');
const dataDir = persistent ? '' : mkdtempSync(join(tmpdir(), 'quanwen-preview-'));
if (!persistent) cpSync(join(__dirname, '../preview-empty'), dataDir, { recursive: true });
Object.assign(process.env, {
  PREVIEW_DATA_DIR: dataDir,
  QUANWEN_PREVIEW: '1',
  ZAI_MODEL: 'glm-4.7-flash',
  ZAI_ROUTINE_MODEL: 'glm-4.7-flash',
  NODE_ENV: 'test',
  USE_PG_MEM: persistent ? 'false' : 'true',
  DATABASE_URL: 'postgres://127.0.0.1:1/disabled',
  JWT_SECRET: persistent ? process.env.QW_TEST_JWT_SECRET : randomBytes(48).toString('hex'),
  PII_ENCRYPTION_KEY: persistent ? process.env.QW_TEST_PII_KEY : randomBytes(32).toString('hex'),
  ENABLE_SWAGGER: '0',
});
void import('../main');
