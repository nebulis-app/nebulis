/**
 * User preferences data access helpers.
 *
 * Encapsulates all direct DB access for the userPreferences table so route
 * handlers do not reach for db.prepare() themselves.
 */
import { z } from 'zod';
import db from './db.js';

// Mirrors src/lib/api/auth.ts's WatermarkPreset — kept in sync manually across
// the client/server boundary, same as every other API-contract type in this app.
//
// Read side stays deliberately loose: `getWatermarkPresets` DROPS entries that
// fail this schema, so a required new field would silently delete every preset
// saved before it existed. x/y/sizePct are the geometry added after the first
// release; absent values mean "preset from before the geometry" and the editor
// applies its old fixed position and pixel size.
export const WatermarkPresetSchema = z.object({
  id: z.string(),
  name: z.string(),
  text: z.string(),
  fontSize: z.number(),
  fontFamily: z.string(),
  color: z.string(),
  bold: z.boolean(),
  italic: z.boolean(),
  opacity: z.number(),
  align: z.enum(['left', 'center', 'right']),
  angle: z.number(),
  /** Font size as a fraction of the rendered picture height. */
  sizePct: z.number().optional(),
  /** 0–1 anchor on the rendered canvas. */
  x: z.number().optional(),
  y: z.number().optional(),
});
export type WatermarkPreset = z.infer<typeof WatermarkPresetSchema>;

export const MAX_WATERMARK_PRESETS = 50;
export const MAX_WATERMARK_NAME = 40;
export const MAX_WATERMARK_TEXT = 2000;

/**
 * What a PUT is allowed to store. Stricter than the read schema on purpose: the
 * write path is the only place that can put bad numbers into the column, and a
 * rejected write is cheaper to explain than a preset that draws off-canvas.
 * Geometry stays optional so an older client (or a client still loaded in a
 * tab) can keep saving presets the pre-feature way.
 */
const WatermarkPresetInputSchema = WatermarkPresetSchema.extend({
  id: z.string().min(1).max(64),
  name: z.string().trim().min(1).max(MAX_WATERMARK_NAME),
  text: z.string().min(1).max(MAX_WATERMARK_TEXT),
  fontSize: z.number().min(1).max(1000),
  fontFamily: z.string().min(1).max(120),
  color: z.string().regex(/^#[0-9a-f]{6}$/i),
  opacity: z.number().min(0).max(100),
  angle: z.number().min(-90).max(90),
  sizePct: z.number().gt(0).lte(1).optional(),
  x: z.number().min(0).max(1).optional(),
  y: z.number().min(0).max(1).optional(),
});

/** The whole array, because PUT replaces it. Names are unique per user, case-insensitively. */
export const WatermarkPresetsBodySchema = z.array(WatermarkPresetInputSchema)
  .max(MAX_WATERMARK_PRESETS)
  .superRefine((presets, ctx) => {
    const names = new Set<string>();
    const ids = new Set<string>();
    presets.forEach((preset, index) => {
      const nameKey = preset.name.replace(/\s+/g, ' ').toLowerCase();
      if (names.has(nameKey)) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate watermark name "${preset.name}"`,
          path: [index, 'name'],
        });
      }
      names.add(nameKey);
      if (ids.has(preset.id)) {
        ctx.addIssue({ code: 'custom', message: 'Duplicate watermark id', path: [index, 'id'] });
      }
      ids.add(preset.id);
    });
  });

interface WatermarkPresetRow {
  watermarkPresets: string;
}

export const LastSeenVersionBodySchema = z.object({
  version: z.string().min(1).max(64),
});

const getWatermarkPresetsStmt = db.prepare<[string], WatermarkPresetRow>(
  'SELECT watermarkPresets FROM userPreferences WHERE userId = ?',
);

const upsertWatermarkPresetsStmt = db.prepare<[string, string]>(`
  INSERT INTO userPreferences (userId, watermarkPresets, updatedAt)
  VALUES (?, ?, datetime('now'))
  ON CONFLICT(userId) DO UPDATE
    SET watermarkPresets = excluded.watermarkPresets,
        updatedAt        = excluded.updatedAt
`);

/**
 * Return the saved watermark presets for the given user.
 * Returns an empty array when no presets have been saved yet. Entries that no
 * longer match WatermarkPresetSchema (hand-edited DB row, older app version)
 * are dropped rather than served raw to the client.
 */
export function getWatermarkPresets(userId: string): WatermarkPreset[] {
  const row = getWatermarkPresetsStmt.get(userId);
  if (!row) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.watermarkPresets);
  } catch {
    return []; // a corrupt row reads as "no presets" instead of failing the whole preferences call
  }
  if (!Array.isArray(parsed)) return [];
  return parsed.filter((p): p is WatermarkPreset => WatermarkPresetSchema.safeParse(p).success);
}

/**
 * Persist the full watermark presets array for the given user, replacing
 * any previously saved value.
 */
export function setWatermarkPresets(userId: string, presets: WatermarkPreset[]): void {
  upsertWatermarkPresetsStmt.run(userId, JSON.stringify(presets));
}

// ─── Release-notes dismissal (lastSeenVersion) ──────────────────────────────
// Used by the "What's New" auto-popup: the frontend compares the user's
// lastSeenVersion to /meta/version on app load and shows the modal when they
// differ. "Got it" updates this column; "Remind me later" leaves it alone.

interface LastSeenVersionRow {
  lastSeenVersion: string | null;
}

const getLastSeenVersionStmt = db.prepare<[string], LastSeenVersionRow>(
  'SELECT lastSeenVersion FROM userPreferences WHERE userId = ?',
);

const upsertLastSeenVersionStmt = db.prepare<[string, string]>(`
  INSERT INTO userPreferences (userId, lastSeenVersion, updatedAt)
  VALUES (?, ?, datetime('now'))
  ON CONFLICT(userId) DO UPDATE
    SET lastSeenVersion = excluded.lastSeenVersion,
        updatedAt       = excluded.updatedAt
`);

/** Return the version the user last acknowledged in the What's New popup, or
 *  null if they've never seen it. New accounts start with the running version
 *  (auth.ts), so null means an account from before that. */
export function getLastSeenVersion(userId: string): string | null {
  const row = getLastSeenVersionStmt.get(userId);
  return row?.lastSeenVersion ?? null;
}

/** Mark `version` as acknowledged for this user. Idempotent. */
export function setLastSeenVersion(userId: string, version: string): void {
  upsertLastSeenVersionStmt.run(userId, version);
}

// ─── "Enjoying Nebulis?" support ask (supportAskSeenAt) ─────────────────────
// Shown once per user. Every way of closing it records it, and the first time wins, so a later
// browser syncing an older local dismissal cannot move the date.

interface SupportAskRow {
  supportAskSeenAt: string | null;
}

const getSupportAskStmt = db.prepare<[string], SupportAskRow>(
  'SELECT supportAskSeenAt FROM userPreferences WHERE userId = ?',
);

const upsertSupportAskStmt = db.prepare<[string, string]>(`
  INSERT INTO userPreferences (userId, supportAskSeenAt, updatedAt)
  VALUES (?, ?, datetime('now'))
  ON CONFLICT(userId) DO UPDATE
    SET supportAskSeenAt = COALESCE(userPreferences.supportAskSeenAt, excluded.supportAskSeenAt),
        updatedAt        = excluded.updatedAt
`);

/** When the user dismissed the support ask (ISO instant), or null if they have not. */
export function getSupportAskSeenAt(userId: string): string | null {
  return getSupportAskStmt.get(userId)?.supportAskSeenAt ?? null;
}

/** Record that the user has seen the support ask and return the stored instant. Idempotent: the first call wins. */
export function setSupportAskSeen(userId: string, now: Date = new Date()): string {
  upsertSupportAskStmt.run(userId, now.toISOString());
  return getSupportAskSeenAt(userId) as string;
}

// ─── Control intro popup (controlIntroSeenAt) ───────────────────────────────
// The "About Control" popup, shown once per user on any browser. The first dismissal keeps its date.

const getControlIntroStmt = db.prepare<[string], { controlIntroSeenAt: string | null }>(
  'SELECT controlIntroSeenAt FROM userPreferences WHERE userId = ?',
);

const upsertControlIntroStmt = db.prepare<[string, string]>(`
  INSERT INTO userPreferences (userId, controlIntroSeenAt, updatedAt)
  VALUES (?, ?, datetime('now'))
  ON CONFLICT(userId) DO UPDATE
    SET controlIntroSeenAt = COALESCE(userPreferences.controlIntroSeenAt, excluded.controlIntroSeenAt),
        updatedAt          = excluded.updatedAt
`);

/** When the user dismissed the Control intro (ISO instant), or null if they have not. */
export function getControlIntroSeenAt(userId: string): string | null {
  return getControlIntroStmt.get(userId)?.controlIntroSeenAt ?? null;
}

/** Record that the user has seen the Control intro and return the stored instant. */
export function setControlIntroSeen(userId: string, now: Date = new Date()): string {
  upsertControlIntroStmt.run(userId, now.toISOString());
  return getControlIntroSeenAt(userId) as string;
}

// ─── Web UI settings (uiSettings) ───────────────────────────────────────────
// A flat key → string map owned by the web client, which mirrors a known list of its browser storage keys here so
// clearing site data or switching browsers does not reset the UI. The server does not interpret the values; it only
// bounds what can be stored. PATCH merges, so two tabs changing different settings do not undo each other.

export type UiSettings = Record<string, string>;

export const MAX_UI_SETTINGS_KEYS = 200;
export const MAX_UI_SETTING_KEY = 120;
export const MAX_UI_SETTING_VALUE = 20_000;

const UiSettingKeySchema = z.string().regex(/^[A-Za-z0-9_.:-]+$/, 'Invalid setting key').min(1).max(MAX_UI_SETTING_KEY);

/** PATCH body: a string sets the key, null removes it. */
export const UiSettingsPatchSchema = z.record(UiSettingKeySchema, z.string().max(MAX_UI_SETTING_VALUE).nullable())
  .refine(patch => Object.keys(patch).length > 0, 'Expected at least one setting')
  .refine(patch => Object.keys(patch).length <= MAX_UI_SETTINGS_KEYS, `At most ${MAX_UI_SETTINGS_KEYS} settings per request`);

interface UiSettingsRow {
  uiSettings: string;
}

const getUiSettingsStmt = db.prepare<[string], UiSettingsRow>(
  'SELECT uiSettings FROM userPreferences WHERE userId = ?',
);

const upsertUiSettingsStmt = db.prepare<[string, string]>(`
  INSERT INTO userPreferences (userId, uiSettings, updatedAt)
  VALUES (?, ?, datetime('now'))
  ON CONFLICT(userId) DO UPDATE
    SET uiSettings = excluded.uiSettings,
        updatedAt  = excluded.updatedAt
`);

/** The stored UI settings, or {} when none were saved. Non-string values (a hand-edited row) are dropped. */
export function getUiSettings(userId: string): UiSettings {
  const row = getUiSettingsStmt.get(userId);
  if (!row) return {};
  let parsed: unknown;
  try {
    parsed = JSON.parse(row.uiSettings);
  } catch {
    return {}; // a corrupt row reads as "nothing saved" instead of failing the client's boot
  }
  if (typeof parsed !== 'object' || parsed === null || Array.isArray(parsed)) return {};
  const out: UiSettings = {};
  for (const [key, value] of Object.entries(parsed)) {
    if (typeof value === 'string') out[key] = value;
  }
  return out;
}

export class UiSettingsLimitError extends Error {}

/**
 * Merge `patch` into the stored settings (null removes a key) and return the result. Read and write run in one
 * transaction so concurrent PATCHes from two tabs cannot lose each other's keys. Throws UiSettingsLimitError when
 * the merged map would hold more than MAX_UI_SETTINGS_KEYS keys.
 */
export const patchUiSettings = db.transaction((userId: string, patch: Record<string, string | null>): UiSettings => {
  const next = getUiSettings(userId);
  for (const [key, value] of Object.entries(patch)) {
    if (value === null) delete next[key];
    else next[key] = value;
  }
  if (Object.keys(next).length > MAX_UI_SETTINGS_KEYS) {
    throw new UiSettingsLimitError(`At most ${MAX_UI_SETTINGS_KEYS} UI settings can be stored`);
  }
  upsertUiSettingsStmt.run(userId, JSON.stringify(next));
  return next;
});
