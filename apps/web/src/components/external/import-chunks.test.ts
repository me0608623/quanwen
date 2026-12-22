import { it, expect } from 'vitest';
import { importChunks } from './import-chunks';
it('chunks ten thousand unique answers, preserves headers, rejects cross-batch duplicate and overflow', () => {
  const text =
    '外部回覆編號\t意見{主題}\n' +
    Array.from({ length: 10000 }, (_, n) => 'ext' + n + '\t' + '服務親切。'.repeat(11 + (n % 10))).join('\n');
  const batches = importChunks(text);
  expect(batches.length).toBeGreaterThan(20);
  expect(batches.flatMap((batch) => batch.split('\n').slice(1))).toEqual(text.split('\n').slice(1));
  for (const batch of batches) {
    expect(batch.split('\n').length).toBeLessThanOrEqual(501);
    expect(
      new TextEncoder().encode(JSON.stringify({ table: batch, batch: true })).length,
    ).toBeLessThanOrEqual(95000);
  }
  expect(() => importChunks(text.replace('ext9999', 'ＥＸＴ0'))).toThrow(/重複/);
  expect(() => importChunks(text + '\nextra\t2')).toThrow(/10,000/);
});
