const LOCAL = /^[a-z0-9_+-]+(?:\.[a-z0-9_+-]+)*$/;
const LABEL = /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?$/;
const TLD = /^[a-z]{2,}$/;

export function memberEmail(value: unknown): string | null {
  if (typeof value !== 'string' || /[^\x00-\x7f]/.test(value)) return null;
  const email = value.trim().toLowerCase();
  const at = email.lastIndexOf('@');
  if (at < 1 || email.length > 254) return null;
  const local = email.slice(0, at);
  const domain = email.slice(at + 1);
  if (local.length > 64 || !LOCAL.test(local) || domain.endsWith('.invalid')) return null;
  const labels = domain.split('.');
  if (labels.length < 2 || !labels.every((l) => l.length <= 63 && LABEL.test(l))) return null;
  return TLD.test(labels[labels.length - 1]) ? email : null;
}
