import { BadRequestException } from '@nestjs/common';
import sharp = require('sharp');

export const MAX_PROOF = 1024 * 1024;

// Only in the identity-checked qw_preview schema and disposable PGlite.
export const PROOF_DDL = `
  CREATE TABLE IF NOT EXISTS mutual_private_images (
    pair_id uuid NOT NULL REFERENCES mutual_pairs(id) ON DELETE CASCADE,
    side char(1) NOT NULL CHECK(side IN ('a','b')),
    owner_id uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    ciphertext text NOT NULL CHECK(length(ciphertext) BETWEEN 1 AND 2000000),
    expires_at timestamptz NOT NULL DEFAULT now() + interval '7 days',
    PRIMARY KEY (pair_id, side)
  );
  REVOKE ALL ON mutual_private_images FROM PUBLIC;
  CREATE INDEX IF NOT EXISTS mutual_private_expiry ON mutual_private_images(expires_at);
`;

export async function sanitizeProof(input: Buffer) {
  if (!input?.length || input.length > MAX_PROOF) throw new BadRequestException('圖片大小須在 1 MB 以內');
  try {
    // Decode bytes independently of file name / MIME. Re-encode a single frame without EXIF, GPS or XMP.
    const photo = sharp(input, { limitInputPixels: 4000000, failOn: 'warning' });
    const info = await photo.metadata();
    if (
      !['jpeg', 'webp', 'png'].includes(info.format ?? '') ||
      (info.pages ?? 1) !== 1 ||
      (info.width ?? 0) < 32 ||
      (info.height ?? 0) < 32
    )
      throw new Error();
    const output = await photo
      .rotate()
      .resize(1600, 1600, { fit: 'inside', withoutEnlargement: true })
      .flatten({ background: '#ffffff' })
      .webp({ quality: 80 })
      .toBuffer();
    if (output.length > MAX_PROOF) throw new Error();
    return output;
  } catch {
    throw new BadRequestException('請改用清晰、非動態的 PNG、JPEG 或 WebP 截圖');
  }
}
