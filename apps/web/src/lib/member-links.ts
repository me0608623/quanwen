const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function surveyRef(value: unknown): string | null {
  return typeof value === 'string' && value.length === 36 && UUID_RE.test(value) ? value : null;
}

export function memberLink(mode: 'login' | 'register', survey?: unknown): string {
  const id = surveyRef(survey);
  return '/auth/' + mode + (id ? '?survey=' + id : '');
}

export function memberHome(kind: 'surveyor' | 'respondent', survey?: unknown): string {
  if (kind === 'surveyor') return '/dashboard';
  const id = surveyRef(survey);
  return '/tasks' + (id ? '/' + id : '');
}
