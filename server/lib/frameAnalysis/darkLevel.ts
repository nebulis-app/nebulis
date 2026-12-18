/**
 * The level of a dark matching a light: what the camera reads with the shutter closed at the same settings (offset
 * plus dark current), to take off the light's background before converting it to electrons (skyBackground.ts).
 *
 * The dark is the one the stacking export would pick (stackingMatch.pickDark: same camera, exposure, gain and binning,
 * close in temperature), falling back to a bias of the same camera, gain and binning (the offset alone; the dark
 * current of a cooled camera is small next to the sky). It must also have the light's offset when both headers say:
 * the offset is the level itself. Its level is measured once, the way a light's background is, and kept.
 */
import db from '../db.js';
import { pickDark, sameCamera, type LightGroupInput } from '../stackingMatch.js';
import { measureOffThread } from './measureOffThread.js';

/** Bumped when how a level is measured changes. */
const DARK_LEVEL_VERSION = 1;
/** The calibration library is scanned at most this often for this purpose. */
const CANDIDATES_TTL_MS = 10 * 60_000;

db.exec(`CREATE TABLE IF NOT EXISTS frameDarkLevels (
  path     TEXT PRIMARY KEY,
  mtimeMs  REAL NOT NULL,
  version  INTEGER NOT NULL,
  level    REAL NOT NULL
)`);
const getLevel = db.prepare<[string], { mtimeMs: number; version: number; level: number }>('SELECT mtimeMs, version, level FROM frameDarkLevels WHERE path = ?');
const putLevel = db.prepare<[string, number, number, number]>(
  `INSERT INTO frameDarkLevels (path, mtimeMs, version, level) VALUES (?, ?, ?, ?)
   ON CONFLICT(path) DO UPDATE SET mtimeMs = excluded.mtimeMs, version = excluded.version, level = excluded.level`,
);

type Stacking = typeof import('../library/stackingExport.js');
type Candidates = Awaited<ReturnType<Stacking['listCalibrationCandidates']>>;
/** The scan in flight or done, shared by the frames measured meanwhile. */
let candidatesCache: { at: number; list: Promise<Candidates> } | null = null;

export interface DarkLevel { level: number; bundle: string }

export type LevelMeasurer = (abs: string) => Promise<number>;
const measureLevel: LevelMeasurer = async abs => (await measureOffThread(abs, null)).background;

/** The level of the dark matching this light, or null when the library has none that fits. */
export async function darkLevelFor(
  lightAbs: string,
  lightName: string,
  measure: LevelMeasurer = measureLevel,
  candidates?: Candidates,
): Promise<DarkLevel | null> {
  // Imported here, not at the top: the stacking export imports this module's caller.
  const stacking: Stacking = await import('../library/stackingExport.js');
  if (!candidates && (!candidatesCache || Date.now() - candidatesCache.at > CANDIDATES_TTL_MS)) {
    const list = stacking.listCalibrationCandidates();
    const entry = { at: Date.now(), list };
    candidatesCache = entry;
    // A failed scan is not kept: the next frame tries again.
    list.catch(() => { if (candidatesCache === entry) candidatesCache = null; });
  }
  const all = candidates ?? await candidatesCache!.list;
  // With no dark and no bias there is nothing to match, so the light is not opened at all.
  if (!all.some(c => c.type === 'dark' || c.type === 'bias')) return null;
  const values = await stacking.readHeaderValuesAsync(lightAbs);
  const settings = stacking.readLightSettings(lightAbs, lightName, values);
  const rig = stacking.rigFromHeader(values);
  const offset = stacking.offsetFromHeader(values);
  const group: LightGroupInput = { night: '', scope: null, rig, offset, ...settings };
  // pickDark hands back the candidate it was given, so its files come with it.
  const picked = pickDark(group, all).pick?.candidate;
  const dark = picked ? all.find(c => c === picked) : undefined;
  const bias = dark ? undefined : all.find(c => c.type === 'bias' && sameCamera(c.rig, rig)
    && (c.gain === null || settings.gain === null || c.gain === settings.gain)
    && (c.binning === null || settings.binning === null || c.binning === settings.binning)
    && (c.offset == null || offset === null || c.offset === offset));
  const chosen = dark ?? bias;
  if (!chosen) return null;
  const file = chosen.files.find(f => /\.(fits?|fts)$/i.test(f.name));
  if (!file) return null;
  // A bundle's offset is read from one of its files, so the file measured here is checked again.
  const darkOffset = stacking.offsetFromHeader(await stacking.readHeaderValuesAsync(file.path));
  if (offset !== null && darkOffset !== null && darkOffset !== offset) return null;

  const mtimeMs = Date.parse(file.modifiedAt) || 0;
  const hit = getLevel.get(file.path);
  if (hit && hit.version === DARK_LEVEL_VERSION && hit.mtimeMs === mtimeMs) return { level: hit.level, bundle: chosen.name };
  const level = await measure(file.path);
  putLevel.run(file.path, mtimeMs, DARK_LEVEL_VERSION, level);
  return { level, bundle: chosen.name };
}

export function _resetDarkLevelsForTests(): void {
  candidatesCache = null;
}
