/**
 * The basic orders under a DWARF's live view, as in the DWARFLAB app: calibrate, go to an object (and track it), shoot with the
 * telephoto's exposure, gain, filter and frame count, stop, and the telephoto focus (a step up or down, to infinity, autofocus). They go through the live status connection (liveStatus.ts),
 * whose notifications then show the progress; each call returns as soon as the order is sent.
 */
import { getCatalogEntry, findCatalogEntryByExactName } from '../catalogLookup.js';
import { resolveCanonicalId } from '../catalogAliases.js';
import { parseDecToDegs, parseRaToDegs } from '../fitsWcs.js';
import { getActiveSite } from '../observingSites.js';
import { dwarfWatcher, optionsForModel, type DwarfMode, type DwarfLight } from './liveStatus.js';
import { dwarfModelOf } from './service.js';

export class DwarfControlError extends Error {
  constructor(readonly code: 'no-site' | 'unknown-object' | 'invalid-settings', message: string) {
    super(message);
  }
}

/** Where the DWARF is, from the active observing site: the calibration and the GOTO need it. */
function sitePlace(): { latitude: number; longitude: number } {
  const site = getActiveSite();
  if (site.latitude === null || site.longitude === null) throw new DwarfControlError('no-site', 'The active observing site has no latitude and longitude');
  return { latitude: site.latitude, longitude: site.longitude };
}

/** A catalog object by id, designation or name, with its coordinates in hours and degrees. */
export function resolveObject(query: string): { id: string; name: string; raHours: number; decDeg: number } {
  const q = query.trim();
  const entry = q ? getCatalogEntry(resolveCanonicalId(q)) ?? findCatalogEntryByExactName(q) : undefined;
  if (!entry || entry.ra === undefined || entry.dec === undefined) throw new DwarfControlError('unknown-object', `No catalog object called "${q}"`);
  // The catalog keeps RA in hours as a number; text coordinates ("00h42m44s") are read as such.
  const raHours = typeof entry.ra === 'number' || /^-?\d+(\.\d+)?$/.test(String(entry.ra)) ? Number(entry.ra) : parseRaToDegs(String(entry.ra)) / 15;
  const decDeg = typeof entry.dec === 'number' || /^-?\d+(\.\d+)?$/.test(String(entry.dec)) ? Number(entry.dec) : parseDecToDegs(String(entry.dec));
  return { id: entry.id, name: entry.id, raHours, decDeg };
}

export async function calibrateDwarf(telescopeId: string): Promise<void> {
  const { latitude, longitude } = sitePlace();
  await dwarfWatcher(telescopeId).calibrate(latitude, longitude);
}

/** The solar system targets Nebulis offers, with the DWARF's index. The Sun is left out: pointing at it needs the solar filter. */
export const DWARF_SOLAR_TARGETS = { mercury: 1, venus: 2, mars: 3, jupiter: 4, saturn: 5, uranus: 6, neptune: 7, moon: 8 } as const;
export type DwarfSolarTarget = keyof typeof DWARF_SOLAR_TARGETS;

/** GOTO to the Moon or a planet, then tracking. */
export async function gotoSolarDwarf(telescopeId: string, target: DwarfSolarTarget): Promise<void> {
  const { latitude, longitude } = sitePlace();
  const name = target.charAt(0).toUpperCase() + target.slice(1);
  await dwarfWatcher(telescopeId).gotoSolar(DWARF_SOLAR_TARGETS[target], name, latitude, longitude);
}

export async function gotoDwarf(telescopeId: string, object: string): Promise<{ id: string }> {
  const target = resolveObject(object);
  const { latitude, longitude } = sitePlace();
  await dwarfWatcher(telescopeId).goto(target, latitude, longitude);
  return { id: target.id };
}

/**
 * Exposure by the DWARF's own index, gain, filter 0 VIS / 1 Astro / 2 HO (null on a model with none, the DWARF II), frames 1 to the
 * DWARF's most. Checked against what the DWARF offers, kept to its model's table. With `auto`, the camera sets the exposure, and gain and
 * filter stay as they are.
 */
export async function shootDwarf(telescopeId: string, settings: { exposure: number; gain: number; filter: number | null; count: number; auto?: boolean }): Promise<void> {
  const watcher = dwarfWatcher(telescopeId);
  await watcher.connection();
  const options = optionsForModel(watcher.status.options, dwarfModelOf(telescopeId));
  const ok = options !== null
    && (settings.auto === true || options.exposures.some(e => e.value === settings.exposure))
    && (settings.auto === true || options.gains.includes(settings.gain))
    && (options.filters.length === 0 ? settings.filter === null : options.filters.some(f => f.index === settings.filter))
    && Number.isInteger(settings.count) && settings.count >= 1 && settings.count <= options.maxCount;
  if (!ok) throw new DwarfControlError('invalid-settings', 'Exposure, gain, filter or frame count is not one the DWARF offers');
  await watcher.shoot(settings);
}

/**
 * Changes one telephoto setting at once: auto on (the exposure to the camera; the gain has no auto mode), or manual exposure and gain, or exposure, gain or
 * filter alone. Checked against what the DWARF offers, kept to its model's table.
 */
export async function applySettingsDwarf(telescopeId: string, change: { auto?: boolean; exposure?: number; gain?: number; filter?: number }): Promise<void> {
  const watcher = dwarfWatcher(telescopeId);
  await watcher.connection();
  const options = optionsForModel(watcher.status.options, dwarfModelOf(telescopeId));
  const ok = options !== null
    && (change.exposure === undefined || options.exposures.some(e => e.value === change.exposure))
    && (change.gain === undefined || options.gains.includes(change.gain))
    && (change.filter === undefined || options.filters.some(f => f.index === change.filter));
  if (!ok) throw new DwarfControlError('invalid-settings', 'Exposure, gain or filter is not one the DWARF offers');
  await watcher.applySettings(change);
}

/** One step of the telephoto focus, up (towards far) or down. */
export async function focusStepDwarf(telescopeId: string, direction: 'up' | 'down'): Promise<void> {
  await dwarfWatcher(telescopeId).focusStep(direction);
}

/** Steps the focus to the infinity position the DWARF keeps. */
export async function focusInfinityDwarf(telescopeId: string): Promise<void> {
  await dwarfWatcher(telescopeId).focusInfinity();
}

/** The astro autofocus: it needs stars in the telephoto. */
export async function autofocusDwarf(telescopeId: string): Promise<void> {
  await dwarfWatcher(telescopeId).autofocus();
}

/** The shooting mode: deep sky or solar system. */
export async function setModeDwarf(telescopeId: string, mode: DwarfMode): Promise<void> {
  await dwarfWatcher(telescopeId).setMode(mode);
}

/** One of the DWARF's own lights, the status ring or the battery level, on or off. */
export async function setLightDwarf(telescopeId: string, light: DwarfLight, on: boolean): Promise<void> {
  await dwarfWatcher(telescopeId).setLight(light, on);
}

export async function stopDwarf(telescopeId: string): Promise<void> {
  await dwarfWatcher(telescopeId).stop();
}
