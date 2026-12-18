// Separate Docker entry point for the disposable Render preview. No external DB.
import { randomBytes } from 'node:crypto';

if (process.env.RENDER_GIT_BRANCH !== 'codex/repair-local-surveys' ||
    process.env.DATABASE_URL || process.env.REDIS_URL || process.env.SMTP_HOST) {
  throw new Error('Expected an isolated survey preview without external storage or mail');
}
Object.assign(process.env, {
  QUANWEN_PREVIEW: '1',
  NODE_ENV: 'test',
  USE_PG_MEM: 'true',
  DATABASE_URL: 'postgres://127.0.0.1:1/disabled',
  JWT_SECRET: randomBytes(48).toString('hex'),
  PII_ENCRYPTION_KEY: randomBytes(32).toString('hex'),
  ENABLE_SWAGGER: '0',
});
void import('../main');
