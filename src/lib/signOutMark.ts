/**
 * Remembers a sign-out the server did not receive. The session cookie is httpOnly, so the page cannot remove it itself, and
 * the login screen would otherwise find it and sign straight back in.
 */
const KEY = 'nebulis_signed_out';

export function markSignedOut(): void {
  try {
    localStorage.setItem(KEY, '1');
  } catch { /* no storage: nothing to remember it with */ }
}

export function clearSignedOutMark(): void {
  try {
    localStorage.removeItem(KEY);
  } catch { /* nothing to clear */ }
}

export function isMarkedSignedOut(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
