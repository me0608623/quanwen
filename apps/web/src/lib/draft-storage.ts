export const FILL_PREFIX = 'qw_fill_v1:';
export const OUTBOX_PREFIX = 'qw_fill_pending:';
export const guestKey = (id: string) => 'qw_fill_guest:' + id;
const PREFIX = 'qw_editor_v1:';

// A late receipt can arrive after another respondent or form revision has
// started using the same survey key in this tab.
export function clearFillDraft(key: string, scope?: string) {
  if (!key || !scope) return;
  try { localStorage.removeItem(OUTBOX_PREFIX + scope); } catch { /* Storage may be disabled. */ }
  const raw = sessionStorage.getItem(key);
  if (raw && JSON.parse(raw)?.scope === scope) sessionStorage.removeItem(key);
}

export function draftKey(owner: string, scope: string) {
  return PREFIX + owner + ':' + scope;
}

export function clearEditorDrafts() {
  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(OUTBOX_PREFIX) || key.startsWith('qw_fill_guest:')) localStorage.removeItem(key);
    }
  } catch { /* Sign-out must still work in private browsing. */ }
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX) || key.startsWith(FILL_PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Browsers can disallow session storage. Sign-out must still succeed.
  }
}

// PostgreSQL JSONB can return object keys in a different order. Preserve array
// order (questions, choices and branches) while comparing object values.
export function serializeDraft(value: unknown): string {
  return JSON.stringify(value, (_key, field) => {
    if (typeof field !== 'object' || field === null || Array.isArray(field)) return field;
    return Object.fromEntries(Object.keys(field).sort().map(key => [key, field[key]]));
  });
}
