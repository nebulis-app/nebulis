/**
 * What a person wants "best" to lean toward (Settings, Best targets). Saved per account, so every app follows it.
 * `countStacked` is the exception: one setting for the server, because goals are shared by every account.
 */
import { z } from 'zod';
import db from '../db.js';
import { getUiSettings } from '../userPreferences.js';
import type { BestSettings } from './types.js';

const shape = {
  quality: z.enum(['quick', 'clean', 'deep', 'showpiece']),
  nightStyle: z.enum(['deeper', 'lighter']),
  lean: z.enum(['started', 'none', 'new']),
  moonless: z.enum(['none', 'galaxies']),
  objects: z.enum(['famous', 'surprise']),
  goalsBy: z.enum(['time', 'snr']),
  framing: z.enum(['normal', 'strict', 'mosaics']),
  avoidMeridian: z.boolean(),
  countStacked: z.boolean(),
};

export const DEFAULT_BEST_SETTINGS: BestSettings = {
  quality: 'clean', nightStyle: 'deeper', lean: 'none', moonless: 'none', objects: 'famous',
  goalsBy: 'time', framing: 'normal', avoidMeridian: false, countStacked: false,
};

const BestSettingsSchema = z.object(shape);
/** PUT /preferences/best: only what changes. An unknown key is refused, so a misspelled one is not quietly lost. */
export const BestSettingsPatchSchema = z.strictObject(shape).partial();
export type BestSettingsPatch = z.infer<typeof BestSettingsPatchSchema>;
/** `ruleOn`: false while the server ranks as it did before these settings, which then change nothing. */
export const BestSettingsResponseSchema = z.object({ settings: BestSettingsSchema, isDefault: z.boolean(), ruleOn: z.boolean() });

const getStmt = db.prepare<[string], { bestSettings: string | null }>('SELECT bestSettings FROM userPreferences WHERE userId = ?');
const putStmt = db.prepare<[string, string]>(`
  INSERT INTO userPreferences (userId, bestSettings, updatedAt) VALUES (?, ?, datetime('now'))
  ON CONFLICT(userId) DO UPDATE SET bestSettings = excluded.bestSettings, updatedAt = excluded.updatedAt
`);
const getCountStmt = db.prepare<[], { countStackedHours: number }>('SELECT countStackedHours FROM appSettings WHERE id = 1');
const putCountStmt = db.prepare<[number]>('UPDATE appSettings SET countStackedHours = ? WHERE id = 1');

export function countStackedHours(): boolean {
  return getCountStmt.get()?.countStackedHours === 1;
}

function parseObject(json: string | null | undefined): Record<string, unknown> {
  try {
    const value: unknown = JSON.parse(json ?? '{}');
    return typeof value === 'object' && value !== null && !Array.isArray(value) ? value as Record<string, unknown> : {};
  } catch {
    return {}; // a corrupt row reads as "nothing chosen"
  }
}

/** The web's Planner preferences from before this card. Read until the account saves its own; the old key stays for an older version. */
function fromPlannerPreferences(userId: string): Record<string, unknown> {
  const old = parseObject(getUiSettings(userId)['planner.preferences']);
  return {
    lean: old.imaged === 'new' ? 'new' : old.imaged === 'more' || old.goalWeight === 'strong' ? 'started' : undefined,
    objects: old.wellKnown === 'none' ? 'surprise' : undefined,
    goalsBy: old.goalsBy, framing: old.framing, avoidMeridian: old.avoidMeridian,
  };
}

export function getBestSettings(userId: string): BestSettings {
  const saved = getStmt.get(userId)?.bestSettings;
  const record = saved ? parseObject(saved) : fromPlannerPreferences(userId);
  const out: Record<string, unknown> = { ...DEFAULT_BEST_SETTINGS };
  for (const [key, schema] of Object.entries(shape)) {
    const value = schema.safeParse(record[key]);
    if (value.success) out[key] = value.data;
  }
  return { ...BestSettingsSchema.parse(out), countStacked: countStackedHours() };
}

export const saveBestSettings = db.transaction((userId: string, patch: BestSettingsPatch): BestSettings => {
  const { countStacked, ...own } = { ...getBestSettings(userId), ...patch };
  putStmt.run(userId, JSON.stringify(own));
  if (patch.countStacked !== undefined) putCountStmt.run(countStacked ? 1 : 0);
  return getBestSettings(userId);
});

export function isDefaultBestSettings(s: BestSettings): boolean {
  return (Object.keys(DEFAULT_BEST_SETTINGS) as (keyof BestSettings)[]).every(k => s[k] === DEFAULT_BEST_SETTINGS[k]);
}

/** Whether this account has made a choice on the card. Until then the web's older Planner choices stand in. */
export function hasSavedBestSettings(userId: string): boolean {
  return !!getStmt.get(userId)?.bestSettings;
}
