import sharp = require('sharp');
import { expect, it } from 'vitest';
import { sanitizeProof, MAX_PROOF } from './proof-image';

it('重編碼並移除原圖識別資訊', async () => {
  const src = await sharp({ create: { width: 1880, height: 700, channels: 3, background: 'white' } })
    .withExif({ IFD0: { Artist: 'PRIVATE_CREATOR' } })
    .jpeg()
    .toBuffer();
  expect((await sharp(src).metadata()).exif).toBeDefined();
  const clean = await sanitizeProof(src);
  const meta = await sharp(clean).metadata();
  expect(meta.width).toBe(1600);
  expect(meta.format).toBe('webp');
  expect(meta.exif).toBeUndefined();
  expect(clean.includes('PRIVATE_CREATOR')).toBe(false);
});
it('拒絕過大圖片、假圖片、向量與錯誤尺寸', async () => {
  for (const input of [
    Buffer.alloc(MAX_PROOF + 1),
    Buffer.from('bad'),
    Buffer.from('<svg width="50" height="80"></svg>'),
    await sharp({ create: { width: 2100, height: 2100, channels: 3, background: 'white' } })
      .png()
      .toBuffer(),
  ])
    await expect(sanitizeProof(input)).rejects.toThrow();
});
