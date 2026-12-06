/**
 * UI settings that follow the user rather than the browser.
 *
 * Components keep reading their settings from localStorage, synchronously, so the first paint never waits on the
 * network. What changes is where those values come from and where writes go:
 *
 *  - Writes to a synced key go through `setUiSetting` / `removeUiSetting`. They land in localStorage at once and
 *    are sent to the server shortly after, grouped into one `PATCH /preferences/ui`.
 *  - At sign-in, `hydrateUiSettings` loads the server's copy into localStorage before the app shell mounts, so every
 *    page reads the user's settings even after site data was cleared or in a browser they have never used. Synced
 *    keys this browser has and the server lacks are sent up, which is also how settings saved before this existed
 *    reach the server the first time.
 *
 * Every key is declared in uiSettingsRegistry.ts as `user` (synced) or `device` (this browser only); these functions
 * take no other key. The sign-in token and sessionStorage are not settings and are not listed.
 */
import i18n, { LANGUAGE_STORAGE_KEY, loadLanguage, normalizeLanguage, reloadLanguageFromBrowser } from '../i18n';
import { fetchJSON, getAuthToken } from './api/client';
import { uiSettingScope, type UiSettingKey } from './uiSettingsRegistry';

export type { UiSettingKey } from './uiSettingsRegistry';

/** Fired on window once the server's settings are in localStorage, so state built before that (theme, nav) can re-read. */
export const UI_SETTINGS_HYDRATED_EVENT = 'nebulis:ui-settings-hydrated';

/** A key whose value follows the signed-in user (scope `user` in uiSettingsRegistry.ts). Only these are synced. */
export function isSyncedUiSetting(key: string): boolean {
  return uiSettingScope(key) === 'user';
}

const FLUSH_DELAY_MS = 400;

/** Changes not yet accepted by the server. null means "remove". */
let pending: Record<string, string | null> = {};
let flushTimer: ReturnType<typeof setTimeout> | null = null;
let flushing: Promise<void> | null = null;
/** False until the server's copy has been loaded: writes made before that stay local, so a default written while the
 *  app boots cannot overwrite the user's saved value. hydrateUiSettings sends up whatever the server still lacks. */
let hydrated = false;

function readLocal(key: string): string | null {
  try { return localStorage.getItem(key); } catch { return null; }
}

function writeLocal(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch { /* storage blocked: the server copy (if any) still carries it */ }
}

function syncing(): boolean {
  return hydrated && getAuthToken() !== null;
}

function queue(key: string, value: string | null): void {
  if (!isSyncedUiSetting(key) || !syncing()) return;
  pending[key] = value;
  if (flushTimer === null) flushTimer = setTimeout(() => { void flushUiSettings(); }, FLUSH_DELAY_MS);
}

/** Store a UI setting in this browser and, for a synced key, on the server. Never throws. */
export function setUiSetting(key: UiSettingKey, value: string): void {
  // Once hydrated, localStorage mirrors the server, so an unchanged value (a provider re-saving its state on mount)
  // has nothing to send.
  if (readLocal(key) === value) return;
  writeLocal(key, value);
  queue(key, value);
}

/** Remove a UI setting here and, for a synced key, on the server. Never throws. */
export function removeUiSetting(key: UiSettingKey): void {
  writeLocal(key, null);
  queue(key, null);
}

/** Reads and writes settings through this module, for helpers that take a `store` argument. */
export interface UiSettingsStore {
  getItem(key: string): string | null;
  setItem(key: UiSettingKey, value: string): void;
}

/** A Storage-shaped view whose writes sync, for helpers that take a `store` argument (see useNavVisibility). */
export const uiSettingsStore: UiSettingsStore = {
  getItem: readLocal,
  setItem: setUiSetting,
};

/** Send queued changes now. A failed send keeps them queued for the next change or page hide; it never throws. */
export async function flushUiSettings(options: { keepalive?: boolean } = {}): Promise<void> {
  if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
  if (flushing) await flushing;
  if (!syncing() || Object.keys(pending).length === 0) return;
  const batch = pending;
  pending = {};
  flushing = fetchJSON('/preferences/ui', {
    method: 'PATCH',
    body: JSON.stringify(batch),
    keepalive: options.keepalive,
  })
    .then(() => undefined)
    .catch(() => {
      // Keep the batch, but let anything changed since win over it.
      pending = { ...batch, ...pending };
    })
    .finally(() => { flushing = null; });
  await flushing;
}

/**
 * Which user's settings this browser's synced keys hold: the id of the last user hydrated here. Kept in this browser
 * only (it is not a synced key). Absent on a browser that has not hydrated since syncing existed.
 */
export const UI_SETTINGS_OWNER_KEY = 'nebulis-ui-settings-owner';

/** Synced keys present in this browser. Storage that cannot be enumerated has none. */
function localSyncedKeys(): string[] {
  const keys: string[] = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key !== null && isSyncedUiSetting(key)) keys.push(key);
    }
  } catch { /* storage not enumerable */ }
  return keys;
}

/**
 * Load the signed-in user's settings into localStorage, then start syncing. Resolves once the app can render with
 * them; a failed load resolves too (the browser's own copy is used and nothing is synced until the next sign-in or
 * reload, so a server we could not read is never overwritten with local values).
 *
 * Synced keys only this browser has, and the server lacks, depend on who last hydrated this browser:
 *  - the same user: they are sent up (a choice made while the server was unreachable);
 *  - nobody yet (a browser that predates syncing): they are sent up, as this browser's settings from before syncing
 *    existed. A shared browser cannot be told apart here, so its first user after the upgrade takes them;
 *  - another user (a shared browser): they are cleared, so one account never inherits another's;
 *  - unknown, because the current user could not be read: they are left alone and not sent.
 */
export async function hydrateUiSettings(): Promise<void> {
  if (getAuthToken() === null) return;
  let server: Record<string, string>;
  let userId: string | null;
  try {
    const [settings, me] = await Promise.all([
      fetchJSON<Record<string, string>>('/preferences/ui'),
      fetchJSON<{ id?: unknown }>('/auth/me').then(u => (typeof u.id === 'string' ? u.id : null), () => null),
    ]);
    server = settings;
    userId = me;
  } catch {
    return;
  }

  const previousOwner = readLocal(UI_SETTINGS_OWNER_KEY);
  const otherUsersSettings = userId !== null && previousOwner !== null && previousOwner !== userId;
  // Upload this browser's own keys only when they are known to be this user's, or when this browser predates the
  // owner record (the migration path for settings saved before syncing existed).
  const uploadLocal = userId !== null && !otherUsersSettings;

  const changed: string[] = [];
  if (otherUsersSettings) {
    for (const key of localSyncedKeys()) {
      if (key in server) continue; // overwritten just below
      writeLocal(key, null);
      changed.push(key);
    }
  }
  for (const [key, value] of Object.entries(server)) {
    if (!isSyncedUiSetting(key)) continue; // a key this version no longer syncs: leave it on the server, ignore here
    if (readLocal(key) !== value) {
      writeLocal(key, value);
      changed.push(key);
    }
  }
  if (userId !== null) writeLocal(UI_SETTINGS_OWNER_KEY, userId);
  hydrated = true;

  if (uploadLocal) {
    for (const key of localSyncedKeys()) {
      if (key in server) continue;
      const value = readLocal(key);
      if (value !== null) pending[key] = value;
    }
  }
  void flushUiSettings();

  if (changed.includes(LANGUAGE_STORAGE_KEY)) {
    const lang = server[LANGUAGE_STORAGE_KEY];
    // No saved language (the previous user's was cleared): detect again from the browser, as on a first visit.
    // Both branches load the language's chunks first (src/i18n.ts): the other four languages are not bundled.
    if (!lang) void reloadLanguageFromBrowser();
    else if (normalizeLanguage(lang) !== normalizeLanguage(i18n.language)) void loadLanguage(lang);
  }
  if (changed.length > 0) {
    window.dispatchEvent(new CustomEvent(UI_SETTINGS_HYDRATED_EVENT, { detail: { changed } }));
  }
}

/** Stop syncing (sign-out, or a token the server rejected). Queued changes are dropped: they belong to that session. */
export function resetUiSettingsSync(): void {
  if (flushTimer !== null) { clearTimeout(flushTimer); flushTimer = null; }
  pending = {};
  hydrated = false;
}

let listenersInstalled = false;

/** Wire the global hooks once: language changes sync, a page hide sends what is queued, a cleared token stops syncing. */
export function installUiSettingsSync(): void {
  if (listenersInstalled || typeof window === 'undefined') return;
  listenersInstalled = true;
  // i18next writes the language to localStorage itself (detection.caches); mirror it to the server.
  i18n.on('languageChanged', (lng) => { queue(LANGUAGE_STORAGE_KEY, lng); });
  window.addEventListener('pagehide', () => { void flushUiSettings({ keepalive: true }); });
  window.addEventListener('nebulis:auth-cleared', resetUiSettingsSync);
}

/** For tests only. */
export function __resetUiSettingsForTests(): void {
  resetUiSettingsSync();
  flushing = null;
}
