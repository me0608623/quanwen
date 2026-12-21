export const FILL_PREFIX = 'qw_fill_v1:';
export const OUTBOX_PREFIX = 'qw_fill_pending:';
export const ANON_KEY = 'quanwen_anon_token_v1';
export const GUEST_PREFIX = 'qw_fill_guest:';
export const guestKey = (id: string) => GUEST_PREFIX + id;
const QUICK_RESUME = 'qw_resume_once';

export function requestResume(id: string, guest: boolean) {
  try {
    sessionStorage.setItem(QUICK_RESUME, JSON.stringify({ id, guest, time: Date.now() }));
  } catch { /* The form still offers the normal resume prompt. */ }
}

export function consumeResume(id: string, guest: boolean) {
  try {
    const raw = sessionStorage.getItem(QUICK_RESUME);
    if (!raw) return false;
    sessionStorage.removeItem(QUICK_RESUME);
    const item = JSON.parse(raw);
    const age = Date.now() - item.time;
    return item.id === id && item.guest === guest && age >= 0 && age < 60000;
  } catch { return false; }
}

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
      if (key.startsWith(OUTBOX_PREFIX) || key.startsWith(GUEST_PREFIX)) localStorage.removeItem(key);
    }
  } catch { /* Sign-out must still work in private browsing. */ }
  clearTabDrafts();
}

export function clearTabDrafts() {
  try {
    sessionStorage.removeItem(QUICK_RESUME);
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
