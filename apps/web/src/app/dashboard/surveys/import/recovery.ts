import { draftKey } from '@/lib/draft-storage';
import { SESSION_OWNER } from '@/lib/token';
import type { ImportResult } from '@/hooks/use-surveys';

type Snapshot = { at: number; source: string; result: ImportResult };
const ttl = 24 * 60 * 60 * 1000;

export function snapshotKey(owner?: string) {
  return owner ? draftKey(owner, 'import-preview-v1') : '';
}

// Only the normalized, validated design may be cached. Never raw uploads,
// provider links, responses, consent, or credentials.
export function canRecover({ template, status, warnings }: ImportResult) {
  if (
    status !== 'preview' ||
    !template?.survey ||
    template.survey.externalUrl ||
    !Array.isArray(warnings) ||
    !warnings.every((w) => typeof w === 'string') ||
    !Array.isArray(template.survey.questions) ||
    !template.survey.questions.length
  )
    return false;
  const { survey } = template;
  if (
    typeof survey.title !== 'string' ||
    (survey.description != null && typeof survey.description !== 'string') ||
    survey.questions.length > 50 ||
    !survey.questions.every(
      (q) =>
        q &&
        typeof q.title === 'string' &&
        typeof q.type === 'string' &&
        (q.description == null || typeof q.description === 'string') &&
        (q.options == null ||
          (Array.isArray(q.options) && q.options.every((o) => o && typeof o.label === 'string'))),
    )
  )
    return false;
  const text = JSON.stringify([template, warnings]);
  return (
    text.length < 500000 &&
    !/(?:https?:|www\.|\S+@\S+\.|(?:access_token|refresh_token|respondent_email|responses|answers)"\s*:)/i.test(
      text,
    )
  );
}

export function discard(key: string) {
  try {
    sessionStorage.removeItem(key);
  } catch {
    /* storage disabled */
  }
}

export function cachePreview(key: string, source: string, result: ImportResult) {
  if (!key) return false;
  try {
    const owner = localStorage.getItem(SESSION_OWNER);
    if (owner && key !== snapshotKey(owner)) return false;
    discard(key);
    if (!canRecover(result)) return false;
    const { template, warnings } = result;
    const preview = {
      status: 'preview',
      id: '',
      questionsCount: template!.survey.questions.length,
      template,
      warnings,
    };
    sessionStorage.setItem(key, JSON.stringify({ at: Date.now(), source, result: preview }));
    return true;
  } catch {
    return false;
  }
}

export function readSnapshot(key: string, sources: readonly string[]): Snapshot | null {
  if (!key) return null;
  try {
    const owner = localStorage.getItem(SESSION_OWNER);
    if (owner && key !== snapshotKey(owner)) return null;
    const raw = sessionStorage.getItem(key);
    if (!raw) return null;
    const saved = JSON.parse(raw);
    const age = Date.now() - saved.at;
    if (age >= 0 && age < ttl && sources.includes(saved.source) && canRecover(saved.result)) return saved;
  } catch {
    /* expired or malformed */
  }
  discard(key);
  return null;
}
