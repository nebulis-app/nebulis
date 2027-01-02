/**
 * Auto-plan engine for "Plan My Night".
 *
 * This is the single canonical implementation of the scheduling algorithm,
 * used by every client (web, iOS, and eventually Android) via
 * POST /api/v1/planner/plan. It replaces two previously-independent
 * implementations (web's src/lib/autoPlan.ts and iOS's AutoPlan.swift) that
 * had drifted: iOS penalized already-imaged objects even when unimagedOnly
 * was off, and used a different named-object tie-break than web. This
 * version keeps web's original (documented, intentional) behavior for both.
 *
 * Given the night's visible catalog and an observer, this builds a sequential
 * imaging plan that:
 *   - focuses on objects the user has NOT imaged before (isAlreadyImaged),
 *     but only when unimagedOnly excludes them outright — once eligible,
 *     already-imaged objects compete on equal footing
 *   - images each object when it sits highest during its time slot (elevation)
 *   - stays away from the moon (skips moon-wrecked slots, penalizes close ones),
 *     judged for the filter type each object is shot through: narrowband
 *     targets (emission nebulas…) tolerate a much closer Moon than galaxies,
 *     so on a bright night the plan naturally turns to them
 *   - fills the night back-to-back from the chosen start time
 *   - leaves out small parts of other galaxies and marks down objects of unknown size
 *   - with favorGoals, leans toward objects with integration time left toward
 *     their per-filter goals, picks the filter for each such block, and
 *     leaves out objects whose goals are all reached
 *
 * The schedule is greedy and per-slot: walking the night in order, each slot
 * takes the highest-scoring remaining object that is actually up (and clear
 * of the moon) during that slot. This guarantees every block has its object
 * in the sky, instead of just sorting by "best overall tonight" and hoping.
 */
import { altAz, crossesMeridian } from './astroCalc.js';
import { CATALOG_STANDING, standingOf } from './catalogStanding.js';
import { recordFor } from './dsoCatalogData.js';
import {
  GOAL_WEIGHT_FACTOR, IMAGED_LEAN, MERIDIAN_CROSSING_PENALTY, MOON_CAUTION_PENALTY, WELL_KNOWN_BONUS,
  resolvePlannerPreferences, type PlannerPreferences, type PlannerPreferencesInput,
} from './plannerPreferences.js';
import { checkMoonProximity, type FilterBand, type MoonProximityResult } from './moonProximity.js';
import { bandForFilterName, bandForObjectType } from './filterBands.js';
import { objectEverVisible, objectVisibleThroughout, type VisibleSkyMap } from './visibilityCheck.js';
import { typeInClass } from './objectCategories.js';
import { seeingAdjustment, type SlotSkyQuality } from './skyQuality.js';

/** `nebulae` is the older spelling of `nebulas`: apps already installed send it, so both are accepted and mean the same. */
export const AUTO_PLAN_FOCUSES = ['all', 'galaxies', 'nebulas', 'nebulae', 'clusters'] as const;
export type AutoPlanFocus = (typeof AUTO_PLAN_FOCUSES)[number];

/** Structural subset of a deep-sky object the planner engine needs. */
export interface PlanCandidate {
  id: string;
  name: string;
  type: string;
  ra: number;
  dec: number;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  constellation: string | null;
  commonNames: string[];
  isAlreadyImaged: boolean;
  /** Integration goals of the object, per filter (see
   *  server/lib/library/integration.ts). Only read when `favorGoals` is on. */
  goals?: GoalProgress[];
  /** How the object sits in the field of the telescope that will shoot it (the client's `classifyFit`, in
   *  src/lib/telescopeFov.ts). Absent or null when the client sent no field or the object's size is unknown: no
   *  effect on the score, except that an unknown size is itself scored as 'tiny' (isUnsizedObscure). */
  frameFit?: FrameFit | null;
}

export type FrameFit = 'fits' | 'tight' | 'tiny' | 'mosaic';

/**
 * Score for how an object fills the frame, in degrees of altitude-equivalent. A comfortable fit gains a little; a
 * tight crop is neutral; an object lost in the frame or needing a mosaic loses ground, so on the same night with the
 * same sky a wide-field rig gets the big nebulae and a long focal length gets the small galaxies. Smaller than the
 * popularity bonus and far smaller than a real altitude gap, so it orders comparable targets rather than sending the
 * plan to a low one.
 */
export const FRAME_FIT_SCORE: Record<FrameFit, number> = { fits: 10, tight: 0, tiny: -15, mosaic: -20 };

/** The frame-fit score with the user's framing preference: doubled when strict, and a mosaic costs nothing when
 *  mosaics are welcome. */
function frameFitScore(fit: FrameFit, prefs: PlannerPreferences): number {
  if (prefs.framing === 'strict') return 2 * FRAME_FIT_SCORE[fit];
  if (prefs.framing === 'mosaics' && fit === 'mosaic') return 0;
  return FRAME_FIT_SCORE[fit];
}

/** From this size (arcminutes) a part of another galaxy is a target of its own, such as NGC346 in the Small Magellanic
 *  Cloud. The planner score stops marking an object down as small at the same size (`smallObjectFactor`). */
export const GALAXY_PART_MIN_ARCMIN = 5;

/** A knot, cluster or star cloud inside another galaxy that is small, or whose size nobody knows. */
function isSmallPartOfGalaxy(t: PlanCandidate): boolean {
  if (standingOf(t.id) !== CATALOG_STANDING.galaxyPart) return false;
  return (t.majorAxisArcmin || recordFor(t.id)?.sizeArcmin || 0) < GALAXY_PART_MIN_ARCMIN;
}

/** No size from the app or the catalog, on an object nobody vouches for: scored like one that is lost in the frame. */
function isUnsizedObscure(t: PlanCandidate): boolean {
  if (t.majorAxisArcmin != null && t.majorAxisArcmin > 0) return false;
  return standingOf(t.id) !== CATALOG_STANDING.wellKnown && recordFor(t.id)?.sizeArcmin == null;
}

/** Moon illumination (%) from which narrowband targets start to gain, and the most they gain at full Moon. */
export const BRIGHT_MOON_FROM = 50;
export const BRIGHT_MOON_NARROWBAND_BONUS = 20;

/** The narrowband bonus for a slot: nothing below BRIGHT_MOON_FROM, rising to the full bonus at a full Moon. */
export function brightMoonNarrowbandBonus(moonIllumination: number): number {
  if (moonIllumination <= BRIGHT_MOON_FROM) return 0;
  return BRIGHT_MOON_NARROWBAND_BONUS * Math.min(1, (moonIllumination - BRIGHT_MOON_FROM) / (100 - BRIGHT_MOON_FROM));
}

export interface GoalProgress {
  /** Canonical filter name; null = the "no filter" goal. */
  filter: string | null;
  goalSec: number;
  remainingSec: number;
  /** Hours still needed to reach the signal-to-noise goal with this filter: 0 once reached, null or absent when not
   *  known. Read only with the `goalsBy: 'snr'` preference, where it decides over the time goal. */
  snrHoursLeft?: number | null;
}

export interface AutoPlanParams {
  targets: PlanCandidate[];
  observerLat: number;
  observerLon: number;
  /** First moment a block may start. */
  windowStart: Date;
  /** Hard end of the planning window. */
  windowEnd: Date;
  /** Length of each imaging block in minutes. */
  slotMinutes: number;
  /** Cap on how many blocks to generate. */
  maxObjects: number;
  /** Altitude floor (degrees). */
  minAlt: number;
  /** Tonight's moon illumination (0-100), for the proximity threshold. */
  moonIllumination: number;
  visibleSkyMap: VisibleSkyMap | null;
  focus?: AutoPlanFocus;
  /** When true, already-imaged objects are excluded entirely from the plan
   *  instead of just competing normally. */
  unimagedOnly?: boolean;
  /** 0 = deterministic, >0 adds randomness so "Shuffle" surfaces
   *  different-but-still-good plans. Degrees of altitude-equivalent. */
  jitter?: number;
  /** Objects a previous plan already showed. "Shuffle" passes them so a new take picks something else; they
   *  still win a slot when nothing else is up, so a slot is never left empty because of it. */
  avoidIds?: string[];
  /** Sky quality for a slot, from the forecast (see skyQuality.ts). Slots it
   *  marks unusable (too cloudy) are left empty and reported in
   *  `skippedSlots`; seeing nudges small targets toward steady hours. Omit,
   *  or return null for a slot, to plan exactly as without a forecast. */
  skyQuality?: (start: Date, end: Date) => SlotSkyQuality | null;
  /** Favor objects with integration time left toward their goals, and leave
   *  out objects whose goals are all reached. Each such block is shot through
   *  the filter with the most time left that the Moon allows (`filter`). */
  favorGoals?: boolean;
  /** Whether the user can shoot narrowband (a dual/tri/narrow-band filter in their gear). Only `false` changes
   *  anything: objects are then judged broadband whatever their type, as before filter-aware planning. */
  narrowbandCapable?: boolean;
  /** Lean toward narrowband targets as the Moon gets brighter. Set when the plan is for a known telescope that can
   *  shoot narrowband (see server/lib/trainRate.ts); off otherwise, so a plan with no telescope is unchanged. */
  preferNarrowbandOnBrightMoon?: boolean;
  /** What the user prefers (Settings → Planner, sent by the web only). Absent keys keep today's rules. */
  preferences?: PlannerPreferencesInput;
}

export interface SkippedSlot {
  start: Date;
  end: Date;
  cloudCover: number;
}

export interface NightPlanResult {
  blocks: PlanBlock[];
  /** Slots left empty because the forecast says they are cloudy. */
  skippedSlots: SkippedSlot[];
  /** Objects left out because every goal on them is reached (favorGoals). */
  goalsComplete: PlanCandidate[];
}

export interface PlanBlock {
  target: PlanCandidate;
  start: Date;
  end: Date;
  meanAlt: number;
  moonSeparation: number;
  moonVerdict: 'ok' | 'caution' | 'warning';
  /** Filter type the block is planned for (from the object type), which the
   *  Moon check above used. Stored on the block when it is scheduled. */
  filterBand: FilterBand;
  /** With favorGoals, the filter picked from the object's goals (null = the
   *  "no filter" goal); undefined for an object without goals. */
  filter?: string | null;
  /** Integration time left on that filter before this block. */
  filterRemainingSec?: number;
  /** Forecast for the block, or null when there was none for it. */
  sky: SlotSkyQuality | null;
}

export function matchesFocus(t: PlanCandidate, focus: AutoPlanFocus): boolean {
  if (focus === 'all') return true;
  if (focus === 'galaxies') return typeInClass(t.type, 'galaxy');
  if (focus === 'nebulas' || focus === 'nebulae') return typeInClass(t.type, 'nebula');
  if (focus === 'clusters') return typeInClass(t.type, 'cluster');
  return true;
}

/** Mean altitude over a slot, sampled at start / middle / end. */
function meanAltitude(
  ra: number,
  dec: number,
  lat: number,
  lon: number,
  start: Date,
  end: Date,
): number {
  const mid = new Date((start.getTime() + end.getTime()) / 2);
  const samples = [start, mid, end].map(t => altAz(ra, dec, lat, lon, t).alt);
  return samples.reduce((a, b) => a + b, 0) / samples.length;
}

/** A goal still open: with `goalsBy: 'snr'` and a known figure, its signal-to-noise goal not reached; else time left. */
function goalOpen(g: GoalProgress, prefs: PlannerPreferences): boolean {
  return prefs.goalsBy === 'snr' && g.snrHoursLeft != null ? g.snrHoursLeft > 0 : g.remainingSec > 0;
}

/** Goals still open; [] when there are none or all are reached. */
export function openGoals(t: PlanCandidate, prefs: PlannerPreferences): GoalProgress[] {
  return (t.goals ?? []).filter(g => g.goalSec > 0 && goalOpen(g, prefs));
}

export function goalsComplete(t: PlanCandidate, prefs: PlannerPreferences): boolean {
  const goals = (t.goals ?? []).filter(g => g.goalSec > 0);
  return goals.length > 0 && goals.every(g => !goalOpen(g, prefs));
}

/** Past this many hours left, a filter counts as far from its signal-to-noise goal, whatever the exact figure. */
export const SNR_NEAR_HOURS = 10;

/**
 * The goal a block shoots. With `goalsBy: 'snr'` and figures known, the filter closest to its signal-to-noise goal,
 * since an hour there brings the object nearest a clean result; else the filter with the most time left.
 */
export function pickGoal(allowed: GoalProgress[], prefs: PlannerPreferences = resolvePlannerPreferences(undefined)): GoalProgress {
  if (prefs.goalsBy === 'snr') {
    const measured = allowed.filter(g => g.snrHoursLeft != null && g.snrHoursLeft > 0);
    if (measured.length > 0) return measured.reduce((a, b) => (b.snrHoursLeft! < a.snrHoursLeft! ? b : a));
  }
  return allowed.reduce((a, b) => (b.remainingSec > a.remainingSec ? b : a));
}

/** A filter's band by its name; unknown names count as broadband, the
 *  cautious reading (same rule as src/lib/filterSuggestion.ts). */
export function bandOfGoal(g: GoalProgress): FilterBand {
  return bandForFilterName(g.filter) ?? 'broadband';
}

/**
 * Score bonus for an object with goals, in degrees of altitude-equivalent:
 * 32 for having time left at all, up to 45 when nothing is shot yet. The floor
 * sits just above the +30 a named object gets, so a project beats a famous
 * object at the same place; the cap and the `minAlt` floor keep it from
 * scheduling a target low in the murk (upstream proposed 20..50, where an
 * almost-finished project lost to every named object). MAX_GOAL_ALT_DEFICIT
 * bounds how far below the best-placed target a boosted one may still win.
 */
export function goalBonus(goals: GoalProgress[], prefs: PlannerPreferences = resolvePlannerPreferences(undefined)): number {
  return GOAL_WEIGHT_FACTOR[prefs.goalWeight] * baseGoalBonus(goals, prefs);
}

function baseGoalBonus(goals: GoalProgress[], prefs: PlannerPreferences): number {
  if (prefs.goalsBy === 'snr') {
    // The closer the nearest filter is to a clean stack, the larger the bonus, over the same 32..45 range.
    const nearest = goals.reduce<number | null>(
      (m, g) => (g.snrHoursLeft != null && g.snrHoursLeft > 0 && (m === null || g.snrHoursLeft < m) ? g.snrHoursLeft : m),
      null,
    );
    if (nearest !== null) return 32 + 13 * (1 - Math.min(nearest, SNR_NEAR_HOURS) / SNR_NEAR_HOURS);
  }
  const total = goals.reduce((a, g) => a + Math.max(0, g.goalSec), 0);
  if (total <= 0) return 0;
  const left = goals.reduce((a, g) => a + Math.min(Math.max(0, g.remainingSec), Math.max(0, g.goalSec)), 0);
  if (left <= 0) return 0;
  return 32 + 13 * (left / total);
}

/**
 * A goal bonus never carries a target past one that sits this many degrees
 * higher in the same slot. The bonus is there to finish projects, not to
 * schedule them in the murk: without a cap, a project at 32 degrees beat an
 * equally famous object at 70.
 */
export const MAX_GOAL_ALT_DEFICIT = 20;

/** Score cut for an object a previous take showed: more than any jitter or the named-object bonus can make up. */
export const AVOID_PENALTY = 200;

export function generateNightPlan(p: AutoPlanParams): PlanBlock[] {
  return generateNightPlanDetailed(p).blocks;
}

/** Same plan, plus the slots skipped for clouds. */
export function generateNightPlanDetailed(p: AutoPlanParams): NightPlanResult {
  const slotMs = Math.max(5, p.slotMinutes) * 60_000;
  const jitter = p.jitter ?? 0;
  const avoid = new Set(p.avoidIds ?? []);
  const prefs = resolvePlannerPreferences(p.preferences);

  // Candidate pool: matching focus and reaching the visible sky at some point
  // in the window. When unimagedOnly is off, already-imaged objects stay in
  // the pool on equal footing (no score penalty, see below) since the user
  // asked for them; unimagedOnly is the only lever that excludes them.
  const completed: PlanCandidate[] = [];
  const pool = p.targets.filter(t => {
    if (!matchesFocus(t, p.focus ?? 'all')) return false;
    if (p.unimagedOnly && t.isAlreadyImaged) return false;
    if (p.favorGoals && goalsComplete(t, prefs)) {
      completed.push(t);
      return false;
    }
    // A quasar is a faint dot and a small part of another galaxy a speck, and the score below does not look at brightness:
    // only plan one the user asked for.
    if ((t.type === 'Quasar' || isSmallPartOfGalaxy(t)) && !(p.favorGoals && openGoals(t, prefs).length > 0)) return false;
    if (
      !objectEverVisible(t.ra, t.dec, p.observerLat, p.observerLon, p.windowStart, p.windowEnd, p.visibleSkyMap)
    ) {
      return false;
    }
    return true;
  });

  const used = new Set<string>();
  const blocks: PlanBlock[] = [];
  const skippedSlots: SkippedSlot[] = [];

  for (
    let slotStart = p.windowStart.getTime();
    slotStart + slotMs <= p.windowEnd.getTime() + 60_000 && blocks.length < p.maxObjects;
    slotStart += slotMs
  ) {
    const start = new Date(slotStart);
    const end = new Date(Math.min(slotStart + slotMs, p.windowEnd.getTime()));

    // Cloudy slot: leave it empty rather than spend a target on it. The slot
    // doesn't count toward maxObjects, so a clear later slot still gets one.
    const sky = p.skyQuality?.(start, end) ?? null;
    if (sky && !sky.usable) {
      skippedSlots.push({ start, end, cloudCover: sky.cloudCover });
      continue;
    }

    type Candidate = {
      target: PlanCandidate;
      meanAlt: number;
      moon: MoonProximityResult;
      band: FilterBand;
      goal: GoalProgress | null;
      score: number;
      boosted: boolean;
    };
    const eligible: Candidate[] = [];

    for (const t of pool) {
      if (used.has(t.id)) continue;
      const meanAlt = meanAltitude(t.ra, t.dec, p.observerLat, p.observerLon, start, end);
      // The user's own floor, never lower than the horizon. (A hidden 10 degree floor used to sit here, so a request
      // for 5 degrees could never be met, while a request for 30 was quietly relaxed below.)
      if (meanAlt < Math.max(p.minAlt, 0)) continue;
      // Inside the visible sky for this slot, not merely at some point in the night (that is the pool filter above).
      if (!objectVisibleThroughout(t.ra, t.dec, p.observerLat, p.observerLon, start, end, p.visibleSkyMap)) continue;

      const check = (band: FilterBand) =>
        checkMoonProximity(t.ra, t.dec, p.observerLat, p.observerLon, start, end, p.moonIllumination, 5, undefined, band);

      // An object with goals is shot through the filter with the most time
      // left among those the Moon allows on this slot: broadband filters
      // only when the Moon is well clear (as the block details suggest),
      // narrowband ones unless it would wreck them. Otherwise the object
      // type decides the band, as before.
      const goals = p.favorGoals ? openGoals(t, prefs) : [];
      let band: FilterBand;
      let moon: MoonProximityResult;
      let goal: GoalProgress | null = null;
      if (goals.length > 0) {
        const byBand = new Map<FilterBand, MoonProximityResult>();
        const moonFor = (b: FilterBand) => {
          let m = byBand.get(b);
          if (!m) { m = check(b); byBand.set(b, m); }
          return m;
        };
        const allowed = goals.filter(g => {
          // Same rule as the no-goals path below: only a "warning" rules a filter out.
          return moonFor(bandOfGoal(g)).verdict !== 'warning';
        });
        if (allowed.length === 0) continue; // the Moon rules out every filter with time left
        goal = pickGoal(allowed, prefs);
        band = bandOfGoal(goal);
        moon = moonFor(band);
      } else {
        // Without narrowband gear the type-derived band would only loosen the Moon check for nothing.
        band = p.narrowbandCapable === false ? 'broadband' : bandForObjectType(t.type);
        moon = check(band);
        if (moon.verdict === 'warning') continue; // moon would wreck it
      }

      // Score (degrees of altitude-equivalent):
      //   + elevation (dominant, so the plan favors well-placed objects)
      //   - moon penalty when the moon is merely close
      //   + popularity bonus for objects with a common name so the plan leans
      //     toward recognizable targets over obscure catalog entries
      //   + seeing fit: small targets gain in steady air (forecast only)
      //   + goal bonus: time left toward integration goals (favorGoals only)
      //   + frame fit: how the object fills the telescope's field (only when the client sent it); an unknown size
      //     counts as 'tiny'
      //   + bright-Moon narrowband bonus (only for a telescope that can shoot narrowband)
      //   + jitter for "Shuffle", minus AVOID_PENALTY for what the last take already showed
      //   ± the user's preferences (Settings → Planner, web only): new or imaged lean, meridian crossing
      // With the default preferences already-imaged status has no score effect: unimagedOnly (above) is the switch
      // for whether imaged objects are eligible at all.
      const moonPenalty = moon.verdict === 'caution' ? MOON_CAUTION_PENALTY[prefs.moonTolerance] : 0;
      const popularBonus = t.commonNames.length > 0 ? WELL_KNOWN_BONUS[prefs.wellKnown] : 0;
      const bonus = goalBonus(goals, prefs);
      const fit = t.frameFit ?? (isUnsizedObscure(t) ? 'tiny' : null);
      const fitScore = fit ? frameFitScore(fit, prefs) : 0;
      const moonBandBonus = p.preferNarrowbandOnBrightMoon && band === 'narrowband' ? brightMoonNarrowbandBonus(p.moonIllumination) : 0;
      const imagedLean = prefs.imaged === 'new' ? (t.isAlreadyImaged ? 0 : IMAGED_LEAN)
        : prefs.imaged === 'more' ? (t.isAlreadyImaged ? IMAGED_LEAN : 0) : 0;
      const meridianPenalty = prefs.avoidMeridian && crossesMeridian(t.ra, p.observerLon, start, end) ? MERIDIAN_CROSSING_PENALTY : 0;
      const score = meanAlt - moonPenalty + popularBonus + seeingAdjustment(sky, t) + bonus + fitScore + moonBandBonus
        + imagedLean - meridianPenalty
        + (jitter > 0 ? (Math.random() * 2 - 1) * jitter : 0)
        - (avoid.has(t.id) ? AVOID_PENALTY : 0);
      const candidate = { target: t, meanAlt, moon, band, goal, score, boosted: bonus > 0 };

      eligible.push(candidate);
    }

    // Best above the floor, where a goal-boosted target is out of the running
    // when something else clears the floor by more than MAX_GOAL_ALT_DEFICIT
    // degrees of altitude. The highest candidate always passes, so a slot is
    // never emptied by this rule.
    const topAlt = eligible.reduce((m, c) => Math.max(m, c.meanAlt), -Infinity);
    let best: Candidate | null = null;
    for (const c of eligible) {
      if (c.boosted && topAlt - c.meanAlt > MAX_GOAL_ALT_DEFICIT) continue;
      if (!best || c.score > best.score) best = c;
    }

    // Nothing cleared the floor and the visible sky for this slot: leave it empty. Scheduling the best of a bad lot
    // gave a 13 degree target to someone who asked for 30.
    const chosen = best;
    if (!chosen) continue;

    used.add(chosen.target.id);
    blocks.push({
      target: chosen.target,
      start,
      end,
      meanAlt: chosen.meanAlt,
      moonSeparation: chosen.moon.minSeparation,
      moonVerdict: chosen.moon.verdict,
      filterBand: chosen.band,
      ...(chosen.goal ? { filter: chosen.goal.filter, filterRemainingSec: chosen.goal.remainingSec } : {}),
      sky,
    });
  }

  return { blocks, skippedSlots, goalsComplete: completed };
}
