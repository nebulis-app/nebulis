/**
 * Plan My Night for one request: the objects the client offers, the night's sky, its clouds and what is already done,
 * put through planNight. Answers in the shape the planner before it did, which every app reads.
 */
import { altAz, getNightWindow } from '../astroCalc.js';
import { bandOfGoal, goalsComplete, matchesFocus, openGoals, pickGoal, type AutoPlanParams, type NightPlanResult, type PlanBlock, type PlanCandidate, type SkippedSlot } from '../autoPlan.js';
import { getById, type DsoEntry } from '../dsoCatalog.js';
import { bandForObjectType } from '../filterBands.js';
import { blockVerdictFor, checkMoonProximity } from '../moonProximity.js';
import { resolvePlannerDarkWindow } from '../plannerNight.js';
import { resolvePlannerPreferences } from '../plannerPreferences.js';
import { hasSavedBestSettings } from './settings.js';
import { PLAN } from './constants.js';
import { buildNightGrid, goodRates, STEP_HOURS, STEP_MS, usesNarrowband } from './goodHours.js';
import { planNight, type PlanTarget } from './plan.js';
import { createRanker, onePerPatch, rankSiteOf, siteAt } from './rank.js';
import type { GoalHours } from './score.js';
import type { BestSettings, ScoredTarget } from './types.js';

export interface BestPlanRequest extends Omit<AutoPlanParams, 'slotMinutes'> {
  /** The longest a block may be. Absent: as long as each object needs. */
  slotMinutes?: number;
  userId: string;
  telescopeId?: string | null;
}

export interface BestPlanAnswer extends NightPlanResult {
  /** Left out because they have the hours they need. */
  finished: PlanCandidate[];
  notWorthIt: boolean;
}

const MAX_WINDOW_MS = 24 * 3_600_000;
/** What Shuffle takes off an object an earlier take showed: it still wins when little else is up. */
const AVOID_FACTOR = 0.2;
/** Shuffle's `jitter` is in degrees of altitude, from the planner before this one: 90 of them could turn any order over. */
const JITTER_FULL = 90;

/** The catalog's object, where the request says it is. One the catalog does not have, such as a comet, as the ranking reads one. */
function entryOf(t: PlanCandidate): DsoEntry {
  const listed = getById(t.id);
  if (listed) return listed.ra === t.ra && listed.dec === t.dec ? listed : { ...listed, ra: t.ra, dec: t.dec };
  return {
    id: t.id, ngcName: t.id, name: t.name, type: t.type, typeCode: t.type, ra: t.ra, dec: t.dec, magnitude: t.magnitude,
    majorAxisArcmin: t.majorAxisArcmin, minorAxisArcmin: null, constellation: t.constellation, commonNames: t.commonNames, messier: null, aliases: [],
  } as DsoEntry;
}

/** The goals sent with the object, as hours on the clock: `undefined` when the request says nothing about goals. */
function goalOf(t: PlanCandidate, favorGoals: boolean | undefined, settings: BestSettings): GoalHours | null | undefined {
  if (favorGoals === undefined) return undefined;
  const goals = favorGoals ? (t.goals ?? []).filter(g => g.goalSec > 0) : [];
  if (goals.length === 0) return null;
  let hours = 0;
  let done = 0;
  for (const g of goals) {
    const left = settings.goalsBy === 'snr' && g.snrHoursLeft != null ? g.snrHoursLeft : g.remainingSec / 3600;
    const whole = Math.max(g.goalSec / 3600, left);
    hours += whole;
    done += whole - left;
  }
  return { hours, doneHours: done };
}

export async function planBestNight(p: BestPlanRequest): Promise<BestPlanAnswer> {
  const saved = rankSiteOf(siteAt(p.observerLat, p.observerLon))!;
  const site = { ...saved, minAlt: Math.max(0, p.minAlt) };

  // The dark hours the request falls in: a block in twilight collects nothing. A request with no dark in it is taken as asked.
  const middle = (p.windowStart.getTime() + p.windowEnd.getTime()) / 2;
  const nights = [-1, 0].map(day => resolvePlannerDarkWindow(getNightWindow(
    new Date(Math.floor((middle + site.lon / 15 * 3_600_000) / 86_400_000 + day) * 86_400_000 + 43_200_000 - site.lon / 15 * 3_600_000), site.lat, site.lon, site.window)));
  const dark = nights.find(n => n && n.start < p.windowEnd && n.end > p.windowStart) ?? null;
  const from = dark && dark.start > p.windowStart ? dark.start : p.windowStart;
  // One request plans one night: without a limit, a window of years would hold the event loop building its grid.
  const to = new Date(Math.min((dark && dark.end < p.windowEnd ? dark.end : p.windowEnd).getTime(), from.getTime() + MAX_WINDOW_MS));

  // An object is judged by its whole night, whatever part of it is being planned.
  // A page loaded before the Best targets card still sends its Planner choices; three of them mean the same here.
  const sent = hasSavedBestSettings(p.userId) ? {} : p.preferences ?? {};
  const overrides = Object.fromEntries(
    Object.entries({ goalsBy: sent.goalsBy, framing: sent.framing, avoidMeridian: sent.avoidMeridian }).filter(([, v]) => v !== undefined),
  ) as Partial<BestSettings>;
  const ranker = await createRanker({
    overrides,
    site, savedSite: saved, start: dark?.start ?? from, end: dark?.end ?? to,
    userId: p.userId, telescopeId: p.telescopeId, narrowbandCapable: p.narrowbandCapable,
  });
  const { settings, telescope } = ranker;
  const prefs = resolvePlannerPreferences({ goalsBy: settings.goalsBy });
  const grid = buildNightGrid(site, from, to);

  const avoid = new Set(p.avoidIds ?? []);
  const reached: PlanCandidate[] = [];
  const offered: { t: PlanCandidate; entry: DsoEntry; r: ScoredTarget; raw: number }[] = [];
  let looked = 0;
  for (const t of p.targets) {
    if (++looked % 500 === 0) await new Promise<void>(done => setImmediate(done));
    if (!matchesFocus(t, p.focus ?? 'all') || (p.unimagedOnly && t.isAlreadyImaged)) continue;
    if (p.favorGoals && goalsComplete(t, prefs)) { reached.push(t); continue; }
    const entry = entryOf(t);
    const r = ranker.score(entry, goalOf(t, p.favorGoals, settings));
    if (!r) continue;
    const shuffle = p.jitter ? 1 + (Math.random() * 2 - 1) * Math.min(1, p.jitter / JITTER_FULL) : 1;
    offered.push({ t, entry, r, raw: r.raw * shuffle * (avoid.has(t.id) ? AVOID_FACTOR : 1) });
  }
  offered.sort((a, b) => b.raw - a.raw || (a.t.id < b.t.id ? -1 : 1));
  const finished = offered.filter(o => o.r.finished).slice(0, PLAN.pool);
  const pool = onePerPatch(offered.filter(o => !o.r.finished), PLAN.pool, o => o.entry);

  const byId = new Map(pool.map(o => [o.t.id, o]));
  const targets = pool.map(({ t, entry, r, raw }): PlanTarget => ({
    id: t.id, ra: entry.ra, dec: entry.dec, raw,
    rates: goodRates(grid, entry, {
      narrowband: usesNarrowband(entry.type, telescope.narrowbandCapable), minAlt: site.minAlt, horizonProfile: site.horizonProfile, skyMap: p.visibleSkyMap,
    }).rates,
    neededHours: r.neededHours, leftHours: r.leftHours, leftBasis: r.leftBasis, finished: false,
  }));

  const skyOf = (t: number) => p.skyQuality?.(new Date(t), new Date(t + STEP_MS)) ?? null;
  const sky = grid.samples.map(s => skyOf(s.t));
  const nightCloudy = ranker.grid.samples.map(s => skyOf(s.t)?.usable === false);
  // Whether tonight is worth setting up for is a question about the whole night, not the part being filled.
  const nightOffers = pool.some(({ entry }) => goodRates(ranker.grid, entry, {
    narrowband: usesNarrowband(entry.type, telescope.narrowbandCapable), minAlt: site.minAlt, horizonProfile: site.horizonProfile, skyMap: p.visibleSkyMap,
  }).rates.reduce((sum, r, k) => sum + (nightCloudy[k] ? 0 : r), 0) * STEP_HOURS >= PLAN.minGoodHours);
  const plan = planNight({
    grid, targets, settings, nightOffers, cloudy: sky.map(s => s !== null && !s.usable), maxBlockMinutes: p.slotMinutes, maxObjects: p.maxObjects,
  });

  const timeOf = (step: number) => new Date(grid.samples[0]!.t + step * STEP_MS);
  const blocks = plan.blocks.map((b): PlanBlock => {
    const { t, entry } = byId.get(b.id)!;
    const [start, end] = [timeOf(b.from), timeOf(b.to)];
    const moonFor = (band: PlanBlock['filterBand']) =>
      checkMoonProximity(entry.ra, entry.dec, site.lat, site.lon, start, end, p.moonIllumination, 5, undefined, band);
    const open = p.favorGoals ? openGoals(t, prefs) : [];
    const allowed = open.filter(g => moonFor(bandOfGoal(g)).verdict !== 'warning');
    const goal = open.length > 0 ? pickGoal(allowed.length > 0 ? allowed : open, prefs) : null;
    const filterBand = goal ? bandOfGoal(goal) : telescope.narrowbandCapable ? bandForObjectType(entry.type) : 'broadband';
    const moon = moonFor(filterBand);
    const steps = grid.samples.slice(b.from, b.to);
    return {
      target: t, start, end, filterBand,
      meanAlt: steps.reduce((sum, s) => sum + altAz(entry.ra, entry.dec, site.lat, site.lon, new Date(s.t + STEP_MS / 2)).alt, 0) / steps.length,
      moonSeparation: moon.minSeparation,
      moonVerdict: blockVerdictFor(moon.minSeparation, moon.threshold, p.moonIllumination),
      ...(goal ? { filter: goal.filter, filterRemainingSec: goal.remainingSec } : {}),
      sky: p.skyQuality?.(start, end) ?? null,
    };
  });

  const skippedSlots: SkippedSlot[] = [];
  for (let k = 0; k < sky.length; k++) {
    if (!sky[k] || sky[k]!.usable) continue;
    const first = k;
    while (k + 1 < sky.length && sky[k + 1] && !sky[k + 1]!.usable) k++;
    const clouds = sky.slice(first, k + 1).reduce((sum, s) => sum + s!.cloudCover, 0) / (k + 1 - first);
    skippedSlots.push({ start: timeOf(first), end: timeOf(k + 1), cloudCover: Math.round(clouds) });
  }
  return { blocks, skippedSlots, goalsComplete: reached, finished: finished.map(o => o.t), notWorthIt: plan.notWorthIt };
}

