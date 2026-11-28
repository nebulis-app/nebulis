/**
 * What the focus guard does and how patient it is, for each telescope. The guard watches the size of the stars in a run's frames and,
 * when they soften past a limit, stops the stack, focuses again and starts the stack again (`focusGuard.ts`).
 *
 * The defaults suit an ordinary night; Setup on the Control page lets a person change them. Every value is clamped to a range that
 * still makes sense, so a typo cannot make the guard refocus every minute or never.
 */
import { z } from 'zod';
import db from '../db.js';

export interface FocusGuardConfig {
  /** Refocus when the stars are this many percent larger than at the start of the run (or since the last refocus). */
  softerPercent: number;
  /** How many of the newest frames are read together, so one bad frame cannot trigger a refocus. */
  confirmFrames: number;
  /** Least time between two refocuses, minutes. */
  cooldownMin: number;
  /** Most refocuses in one run. After that the guard stops watching and says so. */
  maxRefocuses: number;
  /** Extra tries when a focus fails (usually cloud: no stars to focus on). */
  retries: number;
  /** Wait before the first retry, minutes. Each next wait is twice as long, up to 15 minutes. */
  retryWaitMin: number;
  /** The whole recovery (stop, focus, retries, restart) gives up after this many minutes. */
  maxRecoveryMin: number;
}

export const FOCUS_GUARD_DEFAULTS: FocusGuardConfig = {
  softerPercent: 25,
  confirmFrames: 3,
  cooldownMin: 20,
  maxRefocuses: 4,
  retries: 3,
  retryWaitMin: 2,
  maxRecoveryMin: 30,
};

/** The range each setting may take. The page reads these so its inputs agree with the server. */
export const FOCUS_GUARD_LIMITS: Record<keyof FocusGuardConfig, { min: number; max: number }> = {
  softerPercent: { min: 10, max: 100 },
  confirmFrames: { min: 2, max: 8 },
  cooldownMin: { min: 5, max: 120 },
  maxRefocuses: { min: 1, max: 10 },
  retries: { min: 0, max: 8 },
  retryWaitMin: { min: 1, max: 15 },
  maxRecoveryMin: { min: 5, max: 90 },
};

const whole = (key: keyof FocusGuardConfig) => z.number().int().min(FOCUS_GUARD_LIMITS[key].min).max(FOCUS_GUARD_LIMITS[key].max);

/** The body of a save: any subset of the settings. */
export const focusGuardConfigPatchSchema = z.object({
  softerPercent: whole('softerPercent'),
  confirmFrames: whole('confirmFrames'),
  cooldownMin: whole('cooldownMin'),
  maxRefocuses: whole('maxRefocuses'),
  retries: whole('retries'),
  retryWaitMin: whole('retryWaitMin'),
  maxRecoveryMin: whole('maxRecoveryMin'),
}).partial().strict();

/** The stored settings, with a default for anything missing or out of range (an old row, a hand-edited one). */
export function getFocusGuardConfig(telescopeId: string): FocusGuardConfig {
  const row = db.prepare<[string], { config: string }>('SELECT config FROM focusGuardSettings WHERE telescopeId = ?').get(telescopeId);
  const merged: FocusGuardConfig = { ...FOCUS_GUARD_DEFAULTS };
  if (!row) return merged;
  let stored: unknown;
  try { stored = JSON.parse(row.config); } catch { return merged; }
  if (typeof stored !== 'object' || stored === null) return merged;
  for (const key of Object.keys(FOCUS_GUARD_DEFAULTS) as Array<keyof FocusGuardConfig>) {
    const value = (stored as Record<string, unknown>)[key];
    const { min, max } = FOCUS_GUARD_LIMITS[key];
    if (typeof value === 'number' && Number.isInteger(value) && value >= min && value <= max) merged[key] = value;
  }
  return merged;
}

export function saveFocusGuardConfig(telescopeId: string, change: Partial<FocusGuardConfig>): FocusGuardConfig {
  const next = { ...getFocusGuardConfig(telescopeId), ...change };
  db.prepare('INSERT INTO focusGuardSettings (telescopeId, config) VALUES (?, ?) ON CONFLICT(telescopeId) DO UPDATE SET config = excluded.config')
    .run(telescopeId, JSON.stringify(next));
  return next;
}

/** Back to the defaults: the row is dropped, so a later change to the defaults reaches this telescope too. */
export function resetFocusGuardConfig(telescopeId: string): FocusGuardConfig {
  db.prepare('DELETE FROM focusGuardSettings WHERE telescopeId = ?').run(telescopeId);
  return { ...FOCUS_GUARD_DEFAULTS };
}
