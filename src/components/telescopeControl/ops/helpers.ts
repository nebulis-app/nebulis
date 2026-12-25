/** Plain functions and constants the control center panels share. Kept out of the component files so they stay components only. */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { getConnectionKey, importConnectionKey, importDownloadedApp, removeConnectionKey } from '../../../lib/api/seestarScope';

/** A figure that is not known: a dash, so a missing reading never reads as zero. */
export const DASH = '-';

export type TempUnit = 'celsius' | 'fahrenheit';

/** A temperature the telescope reports in Celsius, in the unit chosen in Settings. */
export function toTempUnit(celsius: number, unit: TempUnit): number {
  return unit === 'fahrenheit' ? celsius * 9 / 5 + 32 : celsius;
}

/** "72°F" or "22°C"; `digits` is how many decimals to keep. */
export function formatTemp(celsius: number, unit: TempUnit, digits = 0): string {
  return `${toTempUnit(celsius, unit).toFixed(digits)}°${unit === 'fahrenheit' ? 'F' : 'C'}`;
}

export function show(value: number | null | undefined, format: (n: number) => string): string {
  // An older/partial payload can leave a field undefined; that is "not known", not zero.
  return value == null ? DASH : format(value);
}

const ARCSEC_PER_RADIAN = 206265;

/** Arcseconds on the sky for one pixel. */
export function plateScale(pixelSizeUm: number | null, focalLengthMm: number | null): number | null {
  if (pixelSizeUm === null || focalLengthMm === null || focalLengthMm <= 0) return null;
  return (pixelSizeUm / 1000 / focalLengthMm) * ARCSEC_PER_RADIAN;
}

export type SignalQuality = 'excellent' | 'good' | 'fair' | 'weak';

export function signalQuality(dbm: number): { quality: SignalQuality; bars: 1 | 2 | 3 | 4 } {
  if (dbm >= -50) return { quality: 'excellent', bars: 4 };
  if (dbm >= -60) return { quality: 'good', bars: 3 };
  if (dbm >= -70) return { quality: 'fair', bars: 2 };
  return { quality: 'weak', bars: 1 };
}

export const OPS_TABS = ['operate', 'instruments', 'setup', 'history'] as const;
export type OpsTab = (typeof OPS_TABS)[number];

export function isOpsTab(value: string | null): value is OpsTab {
  return value !== null && (OPS_TABS as readonly string[]).includes(value);
}

/** `suffix` tells the tabs of two panes apart when two telescopes share a page. */
export const tabId = (tab: OpsTab, suffix = '') => `ops-tab-${tab}${suffix}`;
export const panelId = (tab: OpsTab, suffix = '') => `ops-panel-${tab}${suffix}`;

export type SetupSection = 'telescope' | 'alignment' | 'storage' | 'power';
/** The element id of a Setup section, scoped by pane so two telescopes side by side never share one. */
export const setupAnchor = (section: SetupSection, paneKey = '') => `setup-${section}${paneKey}`;

/** The id each section of the Instruments tab carries; `paneKey` tells the two panes of a side-by-side view apart. */
export const instrumentsAnchor = (section: 'pointing' | 'health' | 'hardware' | 'events', paneKey = '') => `instruments-${section}${paneKey}`;

/** ZWO's own download page for the Seestar app. The file is not hosted by Nebulis. */
export const ZWO_APP_PAGE = 'https://www.zwoastro.com/layouts/download-mobile-app-copy/';

/** A third-party download of the same app, offered only as a fallback. Not run by ZWO or Nebulis. */
export const SEESTAR_APP_MIRROR = 'https://apkpure.net/seestar/com.zwo.seestar/';

export const KEY_QUERY = ['seestar-key'] as const;

export function useConnectionKey(enabled = true) {
  return useQuery({ queryKey: KEY_QUERY, queryFn: getConnectionKey, enabled });
}

/** Importing or removing the key, with every query that depends on it refreshed afterwards. */
export function useKeyMutations() {
  const queryClient = useQueryClient();
  const refresh = () => {
    void queryClient.invalidateQueries({ queryKey: KEY_QUERY });
    void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry'] });
    // Which channel is in effect depends on whether the key is there.
    void queryClient.invalidateQueries({ queryKey: ['seestar-prefs'] });
  };
  const upload = useMutation({ mutationFn: importConnectionKey, onSuccess: refresh });
  const useDownloaded = useMutation({ mutationFn: importDownloadedApp, onSuccess: refresh });
  const remove = useMutation({ mutationFn: removeConnectionKey, onSuccess: refresh });
  return { upload, useDownloaded, remove };
}

/** What a typed number commits to: a whole number inside the range, clamped, or null when there is nothing to save (empty, not a whole number, unchanged). */
export function commitNumber(draft: string, current: number, min: number, max: number): number | null {
  if (draft.trim() === '') return null;
  const n = Number(draft);
  if (!Number.isInteger(n) || n === current) return null;
  return Math.min(max, Math.max(min, n));
}

/** The query key for the sync-after-imaging switches, shared by the card and its tests. */
export const SCOPE_SYNC_SETTINGS_KEY = (id: string) => ['seestar-sync-settings', id] as const;
/** The query key for the focus guard's settings, shared by the card and its tests. */
export const FOCUS_GUARD_SETTINGS_KEY = (id: string) => ['seestar-focus-guard-settings', id] as const;

/** The query key for a telescope's native imaging state, shared by the mission card and every card that reads the run. */
export const NATIVE_IMAGING_KEY = (id: string) => ['seestar-native-imaging', id] as const;

/** The query key for a telescope's saved dew heater settings, shared by the numbers card and the heater's own controls. */
export const DEW_HEATER_SETTINGS_KEY = (id: string) => ['seestar-dew-heater-settings', id] as const;

/**
 * The columns of a History row, of the night header over its rows and of the column labels: picture, name, (when), duration, (exposure),
 * integration, frames, (frame quality), status. The three in brackets appear on a wide screen; from the small breakpoint up the rest are
 * columns, and below it the figures are on a line under the name.
 */
export const SESSION_GRID = 'grid items-center gap-x-4 grid-cols-[2.25rem_minmax(0,1fr)_auto] sm:grid-cols-[2.25rem_minmax(0,1fr)_5rem_6rem_6rem_4rem] xl:grid-cols-[2.25rem_minmax(0,1fr)_9rem_5rem_5rem_6rem_6rem_12rem_4rem]';
/** The same row in a narrow pane: the figures are on a line under the name instead of in columns. */
export const SESSION_GRID_NARROW = 'grid items-center gap-x-4 grid-cols-[2.25rem_minmax(0,1fr)_auto]';
