/**
 * What the user prefers Plan My Night to favor (Settings → Planner). Saved per user (`planner.preferences`, a `user`
 * setting, so it follows the account) and sent with each plan request; the server applies them
 * (server/lib/plannerPreferences.ts, which holds the weights). Web only: the apps send none and plan as before.
 *
 * Keys and defaults mirror the server's. Every default is the rule the planner had before preferences existed.
 */
import { removeUiSetting, setUiSetting } from './uiSettings';

export const GOAL_WEIGHTS = ['light', 'normal', 'strong'] as const;
export const GOALS_BY = ['time', 'snr'] as const;
export const MOON_TOLERANCES = ['strict', 'normal', 'relaxed'] as const;
export const IMAGED_PREFERENCES = ['new', 'neutral', 'more'] as const;
export const WELL_KNOWN_PREFERENCES = ['favor', 'some', 'none'] as const;
export const FRAMING_PREFERENCES = ['strict', 'normal', 'mosaics'] as const;

export interface PlannerPreferences {
  goalWeight: (typeof GOAL_WEIGHTS)[number];
  goalsBy: (typeof GOALS_BY)[number];
  moonTolerance: (typeof MOON_TOLERANCES)[number];
  imaged: (typeof IMAGED_PREFERENCES)[number];
  wellKnown: (typeof WELL_KNOWN_PREFERENCES)[number];
  framing: (typeof FRAMING_PREFERENCES)[number];
  avoidMeridian: boolean;
  /** Plan My Night keeps its own choices between openings. Browser side only; never sent to the server. */
  rememberChoices: boolean;
}

export const DEFAULT_PLANNER_PREFERENCES: PlannerPreferences = {
  goalWeight: 'normal',
  goalsBy: 'time',
  moonTolerance: 'normal',
  imaged: 'neutral',
  wellKnown: 'favor',
  framing: 'normal',
  avoidMeridian: false,
  // Only saves setting the window up again; it changes no pick, so it starts on.
  rememberChoices: true,
};

const PREFERENCES_KEY = 'planner.preferences';
const CHOICES_KEY = 'planner.planMyNightChoices';
/** Fired on window when the preferences change in this tab, so an open Plan My Night follows the Settings card. */
export const PLANNER_PREFERENCES_EVENT = 'nebulis:planner-preferences';

const ENUMS: { [K in keyof PlannerPreferences]?: readonly string[] } = {
  goalWeight: GOAL_WEIGHTS,
  goalsBy: GOALS_BY,
  moonTolerance: MOON_TOLERANCES,
  imaged: IMAGED_PREFERENCES,
  wellKnown: WELL_KNOWN_PREFERENCES,
  framing: FRAMING_PREFERENCES,
};

/** The saved preferences, each unknown or missing value replaced by its default. Never throws. */
export function readPlannerPreferences(): PlannerPreferences {
  const out = { ...DEFAULT_PLANNER_PREFERENCES };
  let saved: unknown = null;
  try { saved = JSON.parse(localStorage.getItem(PREFERENCES_KEY) ?? 'null'); } catch { saved = null; }
  if (typeof saved !== 'object' || saved === null) return out;
  const record = saved as Record<string, unknown>;
  for (const key of Object.keys(out) as (keyof PlannerPreferences)[]) {
    const value = record[key];
    const allowed = ENUMS[key];
    if (allowed ? typeof value === 'string' && allowed.includes(value) : typeof value === 'boolean') {
      (out as Record<string, unknown>)[key] = value;
    }
  }
  return out;
}

export function isDefaultPlannerPreferences(p: PlannerPreferences): boolean {
  return (Object.keys(DEFAULT_PLANNER_PREFERENCES) as (keyof PlannerPreferences)[])
    .every(key => p[key] === DEFAULT_PLANNER_PREFERENCES[key]);
}

function announce(): void {
  window.dispatchEvent(new Event(PLANNER_PREFERENCES_EVENT));
}

export function savePlannerPreferences(p: PlannerPreferences): void {
  if (isDefaultPlannerPreferences(p)) removeUiSetting(PREFERENCES_KEY);
  else setUiSetting(PREFERENCES_KEY, JSON.stringify(p));
  if (!p.rememberChoices) removeUiSetting(CHOICES_KEY);
  announce();
}

/** Restore defaults: every preference back, and the remembered Plan My Night choices forgotten. */
export function resetPlannerPreferences(): void {
  removeUiSetting(PREFERENCES_KEY);
  removeUiSetting(CHOICES_KEY);
  announce();
}

/** What the plan request carries: only the choices that differ from the default, so a default user sends nothing. */
export function plannerPreferencesForRequest(p: PlannerPreferences): Partial<Omit<PlannerPreferences, 'rememberChoices'>> | undefined {
  const out: Record<string, unknown> = {};
  for (const key of Object.keys(DEFAULT_PLANNER_PREFERENCES) as (keyof PlannerPreferences)[]) {
    if (key !== 'rememberChoices' && p[key] !== DEFAULT_PLANNER_PREFERENCES[key]) out[key] = p[key];
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

// ─── Plan My Night's own choices, kept when `rememberChoices` is on ───

export interface PlanMyNightChoices {
  splitMode: 'perObject' | 'count';
  minutesPerObject: number;
  objectCount: number;
  focus: string;
  unimagedOnly: boolean;
  avoidClouds: boolean;
  maxCloudCover: number;
  favorGoals: boolean;
}

/** The remembered choices, or null when there are none or they are not to be kept. Unusable values are dropped. */
export function readPlanMyNightChoices(): Partial<PlanMyNightChoices> | null {
  if (!readPlannerPreferences().rememberChoices) return null;
  let saved: unknown = null;
  try { saved = JSON.parse(localStorage.getItem(CHOICES_KEY) ?? 'null'); } catch { return null; }
  if (typeof saved !== 'object' || saved === null) return null;
  const r = saved as Record<string, unknown>;
  const out: Partial<PlanMyNightChoices> = {};
  if (r.splitMode === 'perObject' || r.splitMode === 'count') out.splitMode = r.splitMode;
  const num = (v: unknown, min: number, max: number) => (typeof v === 'number' && Number.isFinite(v) && v >= min && v <= max ? v : undefined);
  const minutes = num(r.minutesPerObject, 5, 24 * 60);
  if (minutes !== undefined) out.minutesPerObject = minutes;
  const count = num(r.objectCount, 1, 50);
  if (count !== undefined) out.objectCount = Math.round(count);
  if (typeof r.focus === 'string') out.focus = r.focus;
  if (typeof r.unimagedOnly === 'boolean') out.unimagedOnly = r.unimagedOnly;
  if (typeof r.avoidClouds === 'boolean') out.avoidClouds = r.avoidClouds;
  const cloud = num(r.maxCloudCover, 0, 100);
  if (cloud !== undefined) out.maxCloudCover = cloud;
  if (typeof r.favorGoals === 'boolean') out.favorGoals = r.favorGoals;
  return out;
}

export function savePlanMyNightChoices(choices: PlanMyNightChoices): void {
  if (!readPlannerPreferences().rememberChoices) return;
  setUiSetting(CHOICES_KEY, JSON.stringify(choices));
}
