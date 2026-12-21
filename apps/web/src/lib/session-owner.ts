export const SESSION_OWNER = 'qw_session_owner';

export function sessionOwner() {
  if (typeof window === 'undefined') return null;
  return localStorage.getItem(SESSION_OWNER);
}
