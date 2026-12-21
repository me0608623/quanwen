import { SESSION_OWNER, sessionOwner } from './session-owner';
import { rememberPosition } from './nearby';
import { clearEditorDrafts } from './draft-storage';

export const TOKEN_KEY = 'qw_token';
export { SESSION_OWNER };
const COOKIE_MAX_AGE = 60 * 60 * 24 * 7; // 7 days

export function setToken(token: string, owner?: string): void {
  if (typeof window === 'undefined') return;
  if (owner && owner !== sessionOwner()) {
    rememberPosition();
    clearEditorDrafts();
  }
  localStorage.setItem(TOKEN_KEY, token);
  if (owner) localStorage.setItem(SESSION_OWNER, owner);
  document.cookie = `${TOKEN_KEY}=${token}; path=/; max-age=${COOKIE_MAX_AGE}; SameSite=Lax${window.location?.protocol === 'https:' ? '; Secure' : ''}`;
}

export function removeToken(): void {
  rememberPosition();
  if (typeof window === 'undefined') return;
  clearEditorDrafts();
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(SESSION_OWNER);
  document.cookie = `${TOKEN_KEY}=; path=/; max-age=0`;
}

export function getToken(): string | null {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(TOKEN_KEY);
}
