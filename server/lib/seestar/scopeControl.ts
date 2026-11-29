/**
 * Commands that only exist on the Seestar's own control channel (port 4700), as typed functions.
 *
 * Method names and parameter shapes follow what the firmware accepts, as documented by the open-source seestarpy project.
 */
import { z } from 'zod';
import { ScopeLinkError, type ScopeLink } from './scopeLink.js';
import { log } from '../logger.js';

const stateSchema = z.object({
  pi_status: z.object({
    battery_capacity: z.number().optional(),
    charger_status: z.string().optional(),
    charge_online: z.boolean().optional(),
    battery_temp: z.number().optional(),
    battery_overtemp: z.boolean().optional(),
    temp: z.number().optional(),
  }).partial().optional(),
  mount: z.object({
    close: z.boolean().optional(),
    equ_mode: z.boolean().optional(),
    tracking: z.boolean().optional(),
    move_type: z.string().optional(),
  }).partial().optional(),
  device: z.object({
    product_model: z.string().optional(),
    firmware_ver_string: z.string().optional(),
    sn: z.string().optional(),
  }).partial().optional(),
});

export interface ScopeState {
  model: string | null;
  firmware: string | null;
  serial: string | null;
  battery: {
    percent: number | null;
    /** What the scope reports: "Charging", "Discharging", "Full" and similar. */
    chargerStatus: string | null;
    charging: boolean | null;
    temperatureC: number | null;
    overTemperature: boolean | null;
  };
  /** True when the arm is folded down (parked). */
  armClosed: boolean | null;
  /** True when the scope is set up for a wedge, which polar alignment needs. */
  eqMode: boolean | null;
  tracking: boolean | null;
}

export async function readScopeState(link: ScopeLink): Promise<ScopeState> {
  const reply = await link.request('get_device_state', { keys: ['pi_status', 'mount', 'device'] }, { idempotent: true });
  const parsed = stateSchema.safeParse(reply.result);
  if (!parsed.success) throw new ScopeLinkError('protocol', 'The telescope sent a status this version does not understand.');
  const { pi_status: power, mount, device } = parsed.data;
  return {
    model: device?.product_model ?? null,
    firmware: device?.firmware_ver_string ?? null,
    serial: device?.sn ?? null,
    battery: {
      percent: power?.battery_capacity ?? null,
      chargerStatus: power?.charger_status ?? null,
      charging: power?.charge_online ?? null,
      temperatureC: power?.battery_temp ?? null,
      overTemperature: power?.battery_overtemp ?? null,
    },
    armClosed: mount?.close ?? null,
    eqMode: mount?.equ_mode ?? null,
    tracking: mount?.tracking ?? null,
  };
}

/** Raises the arm to the horizontal position. */
export async function openArm(link: ScopeLink): Promise<void> {
  await link.request('scope_move_to_horizon');
}

/** Folds the arm down. With `eqMode` the scope parks ready for a wedge, which is the position polar alignment starts from. */
export async function closeArm(link: ScopeLink, eqMode: boolean): Promise<void> {
  log.info({ equ_mode: eqMode }, '[scope] scope_park');
  await link.request('scope_park', { equ_mode: eqMode });
}

/**
 * Folds the arm and, when asked, switches the dew heater off afterwards (the "Turn dew heater off when the arm closes" setting). A heater
 * that will not switch must not make the arm look as if it failed to close, so that error is logged and swallowed.
 */
export async function closeArmThenHeaterOff(link: ScopeLink, eqMode: boolean, heaterOff: boolean): Promise<void> {
  await closeArm(link, eqMode);
  if (!heaterOff) return;
  try {
    await setDewHeater(link, false, 100);
  } catch (err) {
    log.warn({ err: err instanceof Error ? err.message : String(err) }, '[scope] the arm closed but the dew heater would not switch off');
  }
}

/**
 * Turns the dew heater on or off. Checked on an S50 Pro, firmware 9.75, 2026-11-07: this command flips the `heater_enable` setting,
 * which is what the Seestar app's own switch shows and what the page reads back, so the two agree. `set_setting { heater_enable }`
 * is refused ("unexpected param"), and the four entries `pi_output_get2` lists are other outputs: none of them follows the heater.
 */
export async function setDewHeater(link: ScopeLink, on: boolean, power: number): Promise<void> {
  await link.request('pi_output_set2', { heater: { state: on, value: on ? power : 0 } });
}

/** Both of these end with the scope dropping the connection, so a closed socket after the command is the expected outcome. */
export async function rebootScope(link: ScopeLink): Promise<void> {
  await acceptClose(link.request('pi_reboot'));
}

export async function shutDownScope(link: ScopeLink): Promise<void> {
  await acceptClose(link.request('pi_shutdown'));
}

async function acceptClose(pending: Promise<unknown>): Promise<void> {
  try {
    await pending;
  } catch (err) {
    if (err instanceof ScopeLinkError && err.kind === 'closed') return;
    throw err;
  }
}
