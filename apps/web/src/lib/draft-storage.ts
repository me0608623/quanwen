const PREFIX = 'qw_editor_v1:';

export function draftKey(owner: string, scope: string) {
  return PREFIX + owner + ':' + scope;
}

export function clearEditorDrafts() {
  try {
    for (const key of Object.keys(window.sessionStorage)) {
      if (key.startsWith(PREFIX)) sessionStorage.removeItem(key);
    }
  } catch {
    // Browsers can disallow session storage. Sign-out must still succeed.
  }
}
