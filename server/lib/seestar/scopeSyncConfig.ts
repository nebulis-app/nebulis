/**
 * What Nebulis copies from a telescope by itself after imaging, for each telescope (`scopeAutoSync.ts`). Every switch is off until
 * someone turns it on in Setup on the Control page. `syncSubFrames` is its own choice, not the telescope profile's sub-frame setting.
 */
import { z } from 'zod';
import db from '../db.js';

export interface ScopeSyncConfig {
  /** Sync an object once the telescope reports its plan target complete. A target stopped for a refocus is not complete. */
  syncAfterPlanTarget: boolean;
  /** Sync an object when a manual run is stopped, or the telescope ends the stack. Never when a run fails. */
  syncAfterManualRun: boolean;
  /** Also copy the sub-frame files, for both of the above. */
  syncSubFrames: boolean;
}

export const SCOPE_SYNC_DEFAULTS: ScopeSyncConfig = { syncAfterPlanTarget: false, syncAfterManualRun: false, syncSubFrames: false };

/** The body of a save: any subset of the switches. */
export const scopeSyncConfigPatchSchema = z.object({
  syncAfterPlanTarget: z.boolean(),
  syncAfterManualRun: z.boolean(),
  syncSubFrames: z.boolean(),
}).partial().strict();

/** The stored switches, with the default for any that is missing or not a boolean (an old row, a hand-edited one). */
export function getScopeSyncConfig(telescopeId: string): ScopeSyncConfig {
  const merged: ScopeSyncConfig = { ...SCOPE_SYNC_DEFAULTS };
  const row = db.prepare<[string], { config: string }>('SELECT config FROM scopeSyncSettings WHERE telescopeId = ?').get(telescopeId);
  if (!row) return merged;
  let stored: unknown;
  try { stored = JSON.parse(row.config); } catch { return merged; }
  if (typeof stored !== 'object' || stored === null) return merged;
  for (const key of Object.keys(SCOPE_SYNC_DEFAULTS) as Array<keyof ScopeSyncConfig>) {
    const value = (stored as Record<string, unknown>)[key];
    if (typeof value === 'boolean') merged[key] = value;
  }
  return merged;
}

export function saveScopeSyncConfig(telescopeId: string, change: Partial<ScopeSyncConfig>): ScopeSyncConfig {
  const next = { ...getScopeSyncConfig(telescopeId), ...change };
  db.prepare('INSERT INTO scopeSyncSettings (telescopeId, config) VALUES (?, ?) ON CONFLICT(telescopeId) DO UPDATE SET config = excluded.config')
    .run(telescopeId, JSON.stringify(next));
  return next;
}
