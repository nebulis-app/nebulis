/**
 * What a user prefers Plan My Night to favor (Settings → Planner, web only). The web saves them per user and sends
 * them with each `POST /planner/plan`; the apps send none, so they plan exactly as before. Every default is the rule
 * the planner had before preferences existed, so an absent field and a default field plan the same night.
 *
 * The browser has a copy of the keys and defaults in `src/lib/plannerPreferences.ts`; keep the two in step.
 */
import { z } from 'zod';

export const GOAL_WEIGHTS = ['normal', 'light', 'strong'] as const;
export const GOALS_BY = ['time', 'snr'] as const;
export const MOON_TOLERANCES = ['normal', 'strict', 'relaxed'] as const;
export const IMAGED_PREFERENCES = ['neutral', 'new', 'more'] as const;
export const WELL_KNOWN_PREFERENCES = ['favor', 'some', 'none'] as const;
export const FRAMING_PREFERENCES = ['normal', 'strict', 'mosaics'] as const;

/** The request field. Each key is optional: a missing one keeps its default. Never nullable (a Swift client would
 *  omit, not send null, but no app sends this today). */
export const PlannerPreferencesSchema = z.object({
  goalWeight: z.enum(GOAL_WEIGHTS).optional(),
  goalsBy: z.enum(GOALS_BY).optional(),
  moonTolerance: z.enum(MOON_TOLERANCES).optional(),
  imaged: z.enum(IMAGED_PREFERENCES).optional(),
  wellKnown: z.enum(WELL_KNOWN_PREFERENCES).optional(),
  framing: z.enum(FRAMING_PREFERENCES).optional(),
  avoidMeridian: z.boolean().optional(),
});

export type PlannerPreferencesInput = z.infer<typeof PlannerPreferencesSchema>;
export type PlannerPreferences = Required<PlannerPreferencesInput>;

export const DEFAULT_PLANNER_PREFERENCES: PlannerPreferences = {
  goalWeight: 'normal',
  goalsBy: 'time',
  moonTolerance: 'normal',
  imaged: 'neutral',
  wellKnown: 'favor',
  framing: 'normal',
  avoidMeridian: false,
};

export function resolvePlannerPreferences(input: PlannerPreferencesInput | undefined): PlannerPreferences {
  const out = { ...DEFAULT_PLANNER_PREFERENCES };
  for (const [key, value] of Object.entries(input ?? {})) {
    if (value !== undefined) (out as Record<string, unknown>)[key] = value;
  }
  return out;
}

// ─── What each choice weighs, in degrees of altitude-equivalent (the plan's score unit) ───

/** Multiplies the goal bonus. Normal is the bonus as it always was. */
export const GOAL_WEIGHT_FACTOR: Record<(typeof GOAL_WEIGHTS)[number], number> = { normal: 1, light: 0.5, strong: 1.5 };

/** The cut for a slot where the Moon is close but not ruinous ("caution"). A "warning" always rules the slot out. */
export const MOON_CAUTION_PENALTY: Record<(typeof MOON_TOLERANCES)[number], number> = { normal: 10, strict: 25, relaxed: 0 };

/** Lean toward objects not imaged yet, or toward adding to ones already imaged. */
export const IMAGED_LEAN = 15;

/** The bonus for an object with a common name. Favor is the bonus as it always was. */
export const WELL_KNOWN_BONUS: Record<(typeof WELL_KNOWN_PREFERENCES)[number], number> = { favor: 30, some: 15, none: 0 };

/** The cut for a block during which the object crosses the meridian (where a German equatorial mount flips). */
export const MERIDIAN_CROSSING_PENALTY = 25;
