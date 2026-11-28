/**
 * What the automatic dew heater does and how cautious it is, for each telescope (`dewHeater.ts`, rules in the dew heater design notes),
 * plus `offOnArmClose`: whether closing the arm from Nebulis also switches the heater off. That one is not part of the guard; the arm
 * route reads it, so it applies with the guard off too.
 *
 * Every number is clamped to a range that still makes sense, so a typo cannot leave the heater on all night or never on.
 */
import { z } from 'zod';
import db from '../db.js';
import type { DewThresholds } from './dewHeaterLogic.js';

export interface DewHeaterConfig extends DewThresholds {
  /** Below this battery percent, and not charging, the guard keeps the heater off. */
  batteryFloorPercent: number;
  /** Closing the arm from Nebulis switches the heater off afterwards. */
  offOnArmClose: boolean;
}

export const DEW_HEATER_DEFAULTS: DewHeaterConfig = {
  onMarginC: 3,
  offMarginC: 5,
  lookAheadMin: 45,
  minOnMin: 30,
  batteryFloorPercent: 15,
  offOnArmClose: true,
};

type NumberKey = Exclude<keyof DewHeaterConfig, 'offOnArmClose'>;

/** The range each number may take. The page reads these so its inputs agree with the server. */
export const DEW_HEATER_LIMITS: Record<NumberKey, { min: number; max: number }> = {
  onMarginC: { min: 0, max: 8 },
  offMarginC: { min: 1, max: 10 },
  lookAheadMin: { min: 0, max: 120 },
  minOnMin: { min: 5, max: 120 },
  batteryFloorPercent: { min: 0, max: 50 },
};

const NUMBER_KEYS = Object.keys(DEW_HEATER_LIMITS) as NumberKey[];
const whole = (key: NumberKey) => z.number().int().min(DEW_HEATER_LIMITS[key].min).max(DEW_HEATER_LIMITS[key].max);

/** The body of a save: any subset of the settings. */
export const dewHeaterConfigPatchSchema = z.object({
  onMarginC: whole('onMarginC'),
  offMarginC: whole('offMarginC'),
  lookAheadMin: whole('lookAheadMin'),
  minOnMin: whole('minOnMin'),
  batteryFloorPercent: whole('batteryFloorPercent'),
  offOnArmClose: z.boolean(),
}).partial().strict();

/** The stored settings, with a default for anything missing or out of range (an old row, a hand-edited one). */
export function getDewHeaterConfig(telescopeId: string): DewHeaterConfig {
  const merged: DewHeaterConfig = { ...DEW_HEATER_DEFAULTS };
  const row = db.prepare<[string], { config: string }>('SELECT config FROM dewHeaterSettings WHERE telescopeId = ?').get(telescopeId);
  if (!row) return merged;
  let stored: unknown;
  try { stored = JSON.parse(row.config); } catch { return merged; }
  if (typeof stored !== 'object' || stored === null) return merged;
  const values = stored as Record<string, unknown>;
  for (const key of NUMBER_KEYS) {
    const value = values[key];
    const { min, max } = DEW_HEATER_LIMITS[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) merged[key] = value;
  }
  if (typeof values.offOnArmClose === 'boolean') merged.offOnArmClose = values.offOnArmClose;
  return merged;
}

export function saveDewHeaterConfig(telescopeId: string, change: Partial<DewHeaterConfig>): DewHeaterConfig {
  const next = { ...getDewHeaterConfig(telescopeId), ...change };
  // Off must be clearly above on, or the heater would flap between the two.
  next.offMarginC = Math.min(DEW_HEATER_LIMITS.offMarginC.max, Math.max(next.offMarginC, next.onMarginC + 1));
  db.prepare('INSERT INTO dewHeaterSettings (telescopeId, config) VALUES (?, ?) ON CONFLICT(telescopeId) DO UPDATE SET config = excluded.config')
    .run(telescopeId, JSON.stringify(next));
  return next;
}

/** Back to the defaults: the row is dropped, so a later change to the defaults reaches this telescope too. */
export function resetDewHeaterConfig(telescopeId: string): DewHeaterConfig {
  db.prepare('DELETE FROM dewHeaterSettings WHERE telescopeId = ?').run(telescopeId);
  return { ...DEW_HEATER_DEFAULTS };
}
