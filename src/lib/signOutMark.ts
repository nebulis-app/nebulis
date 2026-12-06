/**
 * Remembers a sign-out the server did not receive. The session cookie is httpOnly, so the page cannot remove it itself, and
 * the login screen would otherwise find it and sign straight back in.
 */
import { setUiSetting, removeUiSetting } from './uiSettings';
const KEY = 'nebulis_signed_out';

export function markSignedOut(): void {
  try {
    setUiSetting(KEY, '1');
  } catch { /* no storage: nothing to remember it with */ }
}

export function clearSignedOutMark(): void {
  try {
    removeUiSetting(KEY);
  } catch { /* nothing to clear */ }
}

export function isMarkedSignedOut(): boolean {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
}
