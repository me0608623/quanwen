import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';

function createLocalFile(path, contents) {
  try {
    writeFileSync(new URL('../' + path, import.meta.url), contents, {
      flag: 'wx',
      mode: 0o600,
    });
    console.log('已建立', path);
  } catch (error) {
    if (error.code !== 'EEXIST') throw error;
    console.warn('已保留', path, '，啟動前請確認設定指向本機。');
  }
}

// API startup validates DATABASE_URL even in memory mode. Keep the default
// development salt so the PGlite demo records can be decrypted.
createLocalFile('.env', `# 僅供本機開發
NODE_ENV=development
USE_PG_MEM=true
DATABASE_URL=postgresql://quanwen:quanwen@localhost:5432/quanwen_dev
JWT_SECRET=${randomBytes(32).toString('hex')}
PII_ENCRYPTION_KEY=${randomBytes(32).toString('hex')}
GOOGLE_CLIENT_ID=your_google_client_id
GOOGLE_CLIENT_SECRET=your_google_client_secret
PORT=3001
API_URL=http://localhost:3001
WEB_URL=http://localhost:3000
`);

createLocalFile('apps/web/.env.local', `NEXT_PUBLIC_API_URL=http://localhost:3001/api/v1
NEXT_PUBLIC_OAUTH_PROVIDERS=
`);
