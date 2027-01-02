/** Which telescope the control center shows, and remembering it between visits. */
import { setUiSetting } from './uiSettings';

export interface ScopeChoice {
  id: string;
  online: boolean | null;
}

export const REMEMBER_KEY = 'nebulis-control-telescope';

/**
 * The telescope to show: the one in the address when it exists, else the one used last, else the first that is online, else the
 * first. Null only when there is no telescope the control center can show. An address naming one that is gone or cannot be shown falls through
 * to the others instead of showing an error.
 */
export function pickTelescope(scopes: ScopeChoice[], requested: string | null, remembered: string | null): string | null {
  if (scopes.length === 0) return null;
  const has = (id: string | null): id is string => id !== null && scopes.some(s => s.id === id);
  if (has(requested)) return requested;
  if (has(remembered)) return remembered;
  return (scopes.find(s => s.online === true) ?? scopes[0]).id;
}

/** Storage can be missing or blocked (private windows, site data cleared); the page works the same without it. */
export function readRemembered(): string | null {
  try {
    return localStorage.getItem(REMEMBER_KEY);
  } catch {
    return null;
  }
}

export function remember(id: string): void {
  try {
    setUiSetting(REMEMBER_KEY, id);
  } catch {
    // Not remembered; the next visit picks again.
  }
}

/**
 * Side by side. The address holds the second telescope as `?with=<id>`. The same telescope in both panes is for testing only
 * (`allowSame`), so a window with one telescope can show what two would look like; with it off, the same id twice is ignored.
 */
export interface Pair {
  first: string;
  second: string;
}

/** The second pane's telescope from the address, or null when the page shows one. */
export function pickCompanion(scopes: ScopeChoice[], first: string, withParam: string | null, allowSame: boolean): string | null {
  if (withParam === null || !scopes.some(s => s.id === withParam)) return null;
  if (withParam === first && !allowSame) return null;
  return withParam;
}

/** The telescope the "Side by side" button puts beside the shown one: another one, or (testing only) the same one. Null when there is none. */
export function defaultCompanion(scopes: ScopeChoice[], first: string, allowSame: boolean): string | null {
  const other = scopes.find(s => s.id !== first);
  if (other) return other.id;
  return allowSame && scopes.some(s => s.id === first) ? first : null;
}

/** Choosing `chosen` in one pane. Choosing the telescope the other pane shows swaps them, so two real telescopes are never the same. */
export function choosePaneTelescope(pair: Pair, pane: 'first' | 'second', chosen: string, allowSame: boolean): Pair {
  const other = pane === 'first' ? pair.second : pair.first;
  const swapped = !allowSame && chosen === other;
  const next = swapped ? { first: pair.second, second: pair.first } : { ...pair, [pane]: chosen };
  return next;
}

/** The address for a pair, keeping the rest of the query string. `images` sets or clears the image-only view. */
export function pairHref(pair: Pair, search: string, images?: boolean): string {
  const params = new URLSearchParams(search);
  params.delete('tab');
  params.set('with', pair.second);
  if (images === true) params.set('view', 'images');
  else if (images === false) params.delete('view');
  return `/control/${encodeURIComponent(pair.first)}?${params.toString()}`;
}

/** Side by side with only the two pictures: `?view=images`. */
export function isPairImages(search: string): boolean {
  return new URLSearchParams(search).get('view') === 'images';
}
