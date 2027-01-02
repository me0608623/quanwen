import { createHash, createHmac, randomBytes } from 'node:crypto';

export type Purpose = 'verify' | 'reset';

const TTL_MINUTES: Record<Purpose, number> = { verify: 30, reset: 15 };
const CODE_PATTERN = /^[0-9a-f]{64}$/;
const sha256 = (purpose: Purpose, code: string) =>
  createHash('sha256').update(`${purpose}:${code}`).digest('hex');

export function issueChallenge(purpose: Purpose): { code: string; digest: string; ttlMinutes: number } {
  const code = randomBytes(32).toString('hex');
  return { code, digest: sha256(purpose, code), ttlMinutes: TTL_MINUTES[purpose] };
}

export function challengeDigest(purpose: Purpose, code: unknown): string | null {
  return typeof code === 'string' && CODE_PATTERN.test(code) ? sha256(purpose, code) : null;
}

export function contactProof(userId: string, code: string) {
  return createHmac('sha256', process.env.JWT_SECRET!)
    .update('contact:' + userId + ':' + code)
    .digest('hex');
}

export function validPassphrase(value: unknown): value is string {
  if (typeof value !== 'string' || !value.trim() || value.includes('\0')) return false;
  const bytes = Buffer.from(value, 'utf8');
  return bytes.toString('utf8') === value && [...value].length >= 15 && bytes.length <= 72;
}
