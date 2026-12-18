// Separate Docker entry point for the disposable Render preview. No external DB.
import { cpSync, mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomBytes } from 'node:crypto';

if (process.env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
    process.env.DATABASE_URL || process.env.REDIS_URL || process.env.SMTP_HOST) {
  throw new Error('Expected an isolated survey preview without external storage or mail');
}
const dataDir = mkdtempSync(join(tmpdir(), 'quanwen-preview-'));
cpSync(join(__dirname, '../preview-empty'), dataDir, { recursive: true });
Object.assign(process.env, {
  PREVIEW_DATA_DIR: dataDir,
  // Passport requires a nonempty ID even when OAuth is disabled.
  GOOGLE_CLIENT_ID: 'your_google_client_id',
  GOOGLE_CLIENT_SECRET: 'your_google_client_secret',
  QUANWEN_PREVIEW: '1',
  ZAI_MODEL: 'glm-4.7-flash',
  ZAI_ROUTINE_MODEL: 'glm-4.7-flash',
  NODE_ENV: 'test',
  USE_PG_MEM: 'true',
  DATABASE_URL: 'postgres://127.0.0.1:1/disabled',
  JWT_SECRET: randomBytes(48).toString('hex'),
  PII_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  ENABLE_SWAGGER: '0',
});
void import('../main');
