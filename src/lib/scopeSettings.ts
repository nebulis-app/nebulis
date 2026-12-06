/**
 * The telescope settings the page may write. Mirrors `server/lib/seestar/native/writableSettings.ts`; the parity test keeps the two
 * lists together. Everything else the telescope reports stays read-only.
 */
import { setUiSetting } from './uiSettings';
export type WritableSettingType = 'boolean' | 'number' | 'string';

// `heater_enable` is read-only: the firmware refuses it through set_setting ("unexpected param", fw 9.75). The dew-heater switch
// sets the power output instead.
export const WRITABLE_SETTINGS: Record<string, WritableSettingType> = {
  auto_af: 'boolean',
  stack_after_goto: 'boolean',
  plan_target_af: 'boolean',
  viewplan_gohome: 'boolean',
  expert_mode: 'boolean',
  'stack.save_discrete_frame': 'boolean',
  'stack.save_discrete_ok_frame': 'boolean',
  'stack.dbe': 'boolean',
  'stack.drizzle2x': 'boolean',
  auto_master_dark: 'boolean',
  enable_dark_library: 'boolean',
  light_brightness: 'number',
  'preview.image_transfer_mode': 'string',
};

/** The values a string setting accepts, where the firmware fixes them. */
export const SETTING_VALUES: Record<string, readonly string[]> = {
  'preview.image_transfer_mode': ['Jpg', 'Raw'],
};

/** The bounds a numeric setting takes. The panel clamps to these, so a typed
 *  out-of-range number is never sent to the telescope raw. */
export const SETTING_RANGES: Record<string, { min: number; max: number }> = {
  light_brightness: { min: 0, max: 100 },
};

/** The dew-heater power the page remembers, so the quick switch and the Setup panel agree. Clamped to 0-100. */
export const HEATER_POWER_KEY = 'nebulis_heater_power';

export function storedHeaterPower(): number {
  try {
    // Nothing saved is not 0: Number(null) is 0, which sent "on" to the telescope at 0% power, so the heater never warmed.
    const saved = localStorage.getItem(HEATER_POWER_KEY);
    if (saved === null || saved.trim() === '') return 100;
    const n = Number(saved);
    return Number.isFinite(n) ? Math.min(100, Math.max(0, Math.round(n))) : 100;
  } catch {
    return 100;
  }
}

export function rememberHeaterPower(power: number): void {
  try { setUiSetting(HEATER_POWER_KEY, String(Math.min(100, Math.max(0, Math.round(power))))); } catch { /* the choice still applies this visit */ }
}
