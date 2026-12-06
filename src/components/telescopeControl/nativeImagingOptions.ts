/** What the telescope's own imaging remembers between visits: the exposure and the prep options. Shared by the Image button and the quick picks. */

/** Exposures the telescope's own stacking accepts. */
export const NATIVE_EXPOSURES = [10, 20, 30, 60] as const;
export const NATIVE_KEYS = { exposure: 'nebulis_native_exposure', options: 'nebulis_native_options' } as const;

export interface NativeOptions {
  autofocus: boolean; lightPollution: boolean; focusGuard: boolean; dewHeater: boolean;
  /** Planets only: the telescope holds the planet in the middle from the start. On unless turned off. */
  centerPlanet: boolean;
}

export function storedNativeSettings(): { exposure: number; options: NativeOptions } {
  try {
    const exposure = Number(localStorage.getItem(NATIVE_KEYS.exposure));
    const o = JSON.parse(localStorage.getItem(NATIVE_KEYS.options) ?? 'null') as Partial<NativeOptions> | null;
    return {
      exposure: (NATIVE_EXPOSURES as readonly number[]).includes(exposure) ? exposure : 10,
      options: { autofocus: o?.autofocus ?? true, lightPollution: o?.lightPollution ?? false, focusGuard: o?.focusGuard ?? false, dewHeater: o?.dewHeater ?? false, centerPlanet: o?.centerPlanet ?? true },
    };
  } catch {
    return { exposure: 10, options: { autofocus: true, lightPollution: false, focusGuard: false, dewHeater: false, centerPlanet: true } };
  }
}
