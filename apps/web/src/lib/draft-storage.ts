export const FILL_PREFIX = 'qw_fill_v1:';
const PREFIX = 'qw_editor_v1:';

export function draftKey(owner: string, scope: string) {
  return PREFIX + owner + ':' + scope;
}

export function clearEditorDrafts() {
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
