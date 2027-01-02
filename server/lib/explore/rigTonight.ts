/**
 * "Tonight for this rig": what one telescope, in one optical configuration, should shoot tonight, and why.
 *
 * A target is suggested when, for this rig:
 *  - it fits the field: a comfortable fit or a tight crop in one frame (not lost in it, not a mosaic);
 *  - it suits its filters and tonight's Moon: shot through narrowband when the rig can and the object is an emission
 *    target, broadband otherwise, and the Moon does not wreck that band (the planner's own proximity rule);
 *  - it stays above the site's floor long enough tonight, with the meridian flip's pause taken off for a rig that
 *    flips.
 *
 * Objects in progress come first when they fit: those with integration goals left that tonight's Moon allows. Then
 * the rest, in the shared "best tonight" order, nudged by the fit, the Moon, the hours up and nights already shot with
 * this rig. Every number the reasons need is returned, so each client words them itself.
 */
import type { DsoEntry } from '../dsoCatalog.js';
import { lstHours, visibilityWindow } from '../astroCalc.js';
import { checkMoonProximity, type FilterBand, type MoonVerdict } from '../moonProximity.js';
import { bandForFilterName, bandForObjectType } from '../filterBands.js';
import { brightMoonNarrowbandBonus } from '../autoPlan.js';
import {
  IMAGED_LEAN, MERIDIAN_CROSSING_PENALTY, MOON_CAUTION_PENALTY, resolvePlannerPreferences, type PlannerPreferencesInput,
} from '../plannerPreferences.js';
import { showpieceScore } from './showpiece.js';
import { MIN_RAIL_SHOWPIECE, tonightRank } from './rank.js';
import { classifyFit, type FitAssessment, type FovDeg } from './fit.js';
import type { ExploreSiteContext, TonightIndex } from './visibility.js';

/** Hours a target must stay up tonight to be worth a rig's night, capped at half the dark window on short nights. */
export const MIN_USABLE_HOURS = 2;

/** Candidates whose Moon is checked: the Moon check is the costly part, so only the best are looked at. */
const MOON_CHECKED_PER_RESULT = 4;

export interface RigProfile {
  fov: FovDeg | null;
  /** The rig can shoot narrowband (see trainRate.narrowbandCapableFor). */
  narrowbandCapable: boolean;
  /** Minutes lost at the meridian flip, or null for a rig that does not flip. */
  flipPauseMinutes: number | null;
  /** Filter names the rig lists or has shot through. */
  filters: string[];
}

export interface GoalLeft {
  /** Canonical filter name; null = the "no filter" goal. */
  filter: string | null;
  remainingSec: number;
}

export interface RigTonightInput {
  entries: DsoEntry[];
  site: ExploreSiteContext;
  tonight: TonightIndex;
  moonIllumination: number;
  rig: RigProfile;
  /** Goals with time left, per catalog id. */
  goalsLeft: Map<string, GoalLeft[]>;
  /** Nights this telescope already shot, per catalog id. */
  nightsWithRig: Map<string, number>;
  limit: number;
  /** The Planner preferences that bear on a suggestion, weighed as Plan My Night weighs them. */
  preferences?: PlannerPreferencesInput;
  /** The shared ranking's picks, already in order. Given, they are the answer and this only says why each suits the rig. */
  order?: readonly DsoEntry[];
}

export interface RigTonightReason {
  fit: FitAssessment | null;
  /** When the target is above the site's floor tonight, and for how long once the flip is taken off. */
  usableFrom: string;
  usableTo: string;
  usableHours: number;
  /** When it crosses the meridian while up, for a rig that flips. */
  flip: { at: string; pauseMinutes: number } | null;
  band: FilterBand;
  /** The rig's filters in that band (by name), for "through L-eXtreme". */
  filters: string[];
  moonVerdict: MoonVerdict;
  /** Degrees; null when the Moon is down all the while. */
  moonSeparation: number | null;
  /** The goal tonight serves: the allowed one with the most time left. */
  goal: GoalLeft | null;
  nightsWithRig: number;
  inProgress: boolean;
}

export interface RigTonightPick {
  entry: DsoEntry;
  reason: RigTonightReason;
  score: number;
}

const FIT_BONUS: Record<FitAssessment['tag'], number> = { fits: 5, tight: 0, tiny: 0, mosaic: 0 };
const STARTED_BONUS = 5;

/** The first upper transit in (start, end), for an observer at east longitude `lonDeg`. */
export function meridianTransit(raHours: number, lonDeg: number, start: Date, end: Date): Date | null {
  if (!(end.getTime() > start.getTime())) return null;
  const ha = ((lstHours(start, lonDeg) - raHours) % 24 + 24) % 24;
  const untilHours = ha === 0 ? 0 : 24 - ha;
  // Sidereal hours to mean solar milliseconds.
  const at = start.getTime() + untilHours * 3_600_000 * 0.9972695663;
  return at < end.getTime() ? new Date(at) : null;
}

const round1 = (v: number) => Math.round(v * 10) / 10;

export function rankRigTonight(input: RigTonightInput): RigTonightPick[] {
  const { site, tonight, rig } = input;
  const prefs = resolvePlannerPreferences(input.preferences);
  const darkHours = (tonight.end.getTime() - tonight.start.getTime()) / 3_600_000;
  const minHours = Math.min(MIN_USABLE_HOURS, darkHours / 2);
  const narrowbandFilters = rig.filters.filter(f => bandForFilterName(f) === 'narrowband');
  const broadbandFilters = rig.filters.filter(f => bandForFilterName(f) !== 'narrowband');

  type Pre = { entry: DsoEntry; fit: FitAssessment | null; from: Date; to: Date; hours: number; flip: Date | null; pre: number; started: number; goals: GoalLeft[] };
  const pre: Pre[] = [];
  for (const entry of input.order ?? input.entries) {
    const up = tonight.byId.get(entry.id);
    if (!up) continue;
    const fit = rig.fov ? classifyFit(rig.fov, entry.majorAxisArcmin, entry.minorAxisArcmin) : null;
    // With a known field, only what one frame holds well (and mosaics for someone who shoots them); without one, the
    // size cannot be judged.
    const wanted = fit && (fit.tag === 'fits' || fit.tag === 'tight' || (fit.tag === 'mosaic' && prefs.framing === 'mosaics'));
    if (!input.order && rig.fov && !wanted) continue;
    const goals = (input.goalsLeft.get(entry.id) ?? []).filter(g => g.remainingSec > 0);
    const started = input.nightsWithRig.get(entry.id) ?? 0;
    const showpiece = showpieceScore(entry);
    if (!input.order && goals.length === 0 && showpiece < MIN_RAIL_SHOWPIECE) continue;
    const w = visibilityWindow(entry.ra, entry.dec, site.lat, site.lon, tonight.start, tonight.end, site.minAlt, site.horizonProfile);
    if (!w.rises || !w.sets) continue;
    const flip = rig.flipPauseMinutes !== null ? meridianTransit(entry.ra, site.lon, w.rises, w.sets) : null;
    const hours = (w.sets.getTime() - w.rises.getTime()) / 3_600_000 - (flip ? (rig.flipPauseMinutes ?? 0) / 60 : 0);
    if (!input.order && hours < minHours) continue;
    const score = tonightRank(up.score, showpiece) * 100
      + (fit ? FIT_BONUS[fit.tag] * (prefs.framing === 'strict' ? 2 : 1) : 0)
      + Math.min(hours, 8)
      // Nights already shot with this rig count for it, unless the user leans toward new targets.
      + (prefs.imaged === 'new' ? (started > 0 ? 0 : IMAGED_LEAN) : started > 0 ? (prefs.imaged === 'more' ? IMAGED_LEAN : STARTED_BONUS) : 0)
      - (prefs.avoidMeridian && meridianTransit(entry.ra, site.lon, w.rises, w.sets) ? MERIDIAN_CROSSING_PENALTY : 0);
    pre.push({ entry, fit, from: w.rises, to: w.sets, hours, flip, pre: score, started, goals });
  }

  // Objects with goals are all checked; of the rest, only the best few per result asked for.
  const withGoals = input.order ? [] : pre.filter(p => p.goals.length > 0);
  const others = input.order ? pre : pre.filter(p => p.goals.length === 0).sort((a, b) => b.pre - a.pre).slice(0, input.limit * MOON_CHECKED_PER_RESULT);

  const picks: RigTonightPick[] = [];
  for (const p of [...withGoals, ...others]) {
    const { entry } = p;
    const moonFor = (band: FilterBand) =>
      checkMoonProximity(entry.ra, entry.dec, site.lat, site.lon, p.from, p.to, input.moonIllumination, 10, undefined, band);
    const bandOfGoal = (g: GoalLeft): FilterBand => bandForFilterName(g.filter) ?? 'broadband';

    let band: FilterBand;
    let goal: GoalLeft | null = null;
    let moon;
    // A goal the rig cannot shoot (a narrowband one on a broadband-only rig) is not served tonight.
    const shootable = p.goals.filter(g => rig.narrowbandCapable || bandOfGoal(g) === 'broadband');
    const allowed = shootable
      .map(g => ({ g, moon: moonFor(bandOfGoal(g)) }))
      .filter(x => x.moon.verdict !== 'warning');
    if (allowed.length > 0) {
      const best = allowed.reduce((a, b) => (b.g.remainingSec > a.g.remainingSec ? b : a));
      goal = best.g;
      band = bandOfGoal(best.g);
      moon = best.moon;
    } else {
      // Not in progress tonight (no goal, or the Moon rules every open filter out): judged like any target, and it
      // must still be one worth a rail on its own.
      if (!input.order && showpieceScore(entry) < MIN_RAIL_SHOWPIECE) continue;
      band = rig.narrowbandCapable ? bandForObjectType(entry.type) : 'broadband';
      moon = moonFor(band);
      // The ranking has its own nearest distance to the Moon, and has already counted what its light costs.
      if (!input.order && moon.verdict === 'warning') continue;
    }

    const inProgress = goal !== null;
    const score = p.pre
      - (moon.verdict === 'caution' ? MOON_CAUTION_PENALTY[prefs.moonTolerance] : 0)
      + (band === 'narrowband' && rig.narrowbandCapable ? brightMoonNarrowbandBonus(input.moonIllumination) / 2 : 0);
    picks.push({
      entry,
      score,
      reason: {
        fit: p.fit,
        usableFrom: p.from.toISOString(),
        usableTo: p.to.toISOString(),
        usableHours: round1(p.hours),
        flip: p.flip && rig.flipPauseMinutes !== null ? { at: p.flip.toISOString(), pauseMinutes: rig.flipPauseMinutes } : null,
        band,
        filters: band === 'narrowband' ? narrowbandFilters : broadbandFilters,
        moonVerdict: moon.verdict,
        moonSeparation: Number.isFinite(moon.minSeparation) ? round1(moon.minSeparation) : null,
        goal,
        nightsWithRig: p.started,
        inProgress,
      },
    });
  }

  if (input.order) return picks.slice(0, input.limit);
  return picks
    .sort((a, b) => Number(b.reason.inProgress) - Number(a.reason.inProgress) || b.score - a.score)
    .slice(0, input.limit);
}
