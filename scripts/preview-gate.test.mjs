import test from 'node:test';
import assert from 'node:assert/strict';
import { verify, fingerprint } from './preview-gate.mjs';
test('無紀錄、錯誤或舊版本皆不可部署', () => {
  const hash = fingerprint();
  verify(hash, hash + '\n');
  for (const invalid of ['', hash.slice(1), '0'.repeat(64)])
    assert.throws(() => verify(hash, invalid));
});
