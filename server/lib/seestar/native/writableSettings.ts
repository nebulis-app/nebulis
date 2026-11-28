/**
 * The telescope settings the page may write, with the type each one takes. Everything else stays read-only: a wrong shape either does
 * nothing or, worse, changes something no one meant to change. `beep_volume` and `auto_power_off` are left out until their value shapes
 * are verified on hardware.
 */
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
  // The transfer the telescope uses for its previews; the values are the firmware's own (`Jpg` or `Raw`, fw 8.46+).
  'preview.image_transfer_mode': 'string',
};

/** The values a string setting accepts, where the firmware fixes them. */
export const SETTING_VALUES: Record<string, readonly string[]> = {
  'preview.image_transfer_mode': ['Jpg', 'Raw'],
};

/** These are safe to change while the telescope is imaging or planning; the rest wait for it to be idle. */
export const SAFE_WHILE_BUSY = new Set(['light_brightness']);
