/**
 * How far an object is from a clean result, per filter: the signal-to-noise its stack has reached, and the hours of
 * exposure still needed to reach the goal (Settings → Library → Signal-to-noise goal).
 *
 * Everything comes from what Frame Analysis already measured: for each sub-frame where the object could be placed,
 * `target.snr` says how far the object's brighter part stands out of the sky's noise in that one frame. Stacking adds
 * frames the way their noise adds: the stack's signal-to-noise is the square root of the sum of each frame's squared
 * signal-to-noise. So a clouded or hazy frame, whose own figure is low, adds almost nothing, as in a weighted stack,
 * and a frame that is not kept (the user rejected it, or Frame Analysis graded it bad and the user did not keep it)
 * adds nothing at all.
 *
 * The hours left come from the same frames: the typical squared signal-to-noise each second of exposure brings with
 * this filter (the median over its measured frames, so one great night or one foggy one does not set it), and what is
 * still missing to the goal. Frames that are not measured (no plate solution, or not opened yet) are counted at that
 * typical rate, and the result says how much of it is measured.
 *
 * The figure is in Frame Analysis's own units (a grid of blocks, not single pixels), so it compares an object's
 * filters and nights, and a rig's objects, rather than matching a number another program would print. Frames from
 * rigs with very different sampling mix less well; that is said in the help.
 */
import { getSettingsData } from '../telescopes.js';
import { buildSessionReport } from '../frameAnalysis/service.js';
import { frameAnalysisGeneration } from '../frameAnalysis/cache.js';
import { getFilterAliasMap, listSubFrames, normalizeFilterName, NO_FILTER, readSubFrameHeaders } from './integration.js';

export const DEFAULT_SNR_GOAL = 100;

export interface FilterSignalToNoise {
  /** Canonical filter name, or null for the "no filter" bucket. */
  filter: string | null;
  /** The stack's signal-to-noise: measured frames, plus the unmeasured ones at the filter's typical rate. */
  snr: number;
  /** The goal it is judged against. */
  goal: number;
  /** Hours of exposure still needed to reach the goal at the typical rate; 0 once reached. Null with no rate. */
  hoursLeft: number | null;
  /** Light frames counted (those not kept left out), and how many of them were measured. */
  frames: number;
  measuredFrames: number;
  /** Seconds of exposure of those frames. */
  exposureSec: number;
  /** Squared signal-to-noise one hour of exposure brings with this filter (the median frame's), or null. */
  perHour: number | null;
}

export interface ObjectSignalToNoise {
  objectId: string;
  goal: number;
  filters: FilterSignalToNoise[];
}

/** One light frame, as the estimate reads it. Exported for the tests. */
export interface SnrFrame {
  filter: string;
  exposureSec: number;
  /** The frame's own `target.snr`, or null when the object was not measured in it. */
  snr: number | null;
  /** Not kept: rejected by the user, or graded bad by Frame Analysis and not kept by the user. */
  rejected: boolean;
}

export function snrGoal(): number {
  const configured = getSettingsData().snrGoal;
  return typeof configured === 'number' && configured > 0 ? configured : DEFAULT_SNR_GOAL;
}

const median = (xs: number[]): number | null => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const round1 = (v: number) => Math.round(v * 10) / 10;

/** The estimate for each filter, from the frames. Pure. */
export function estimateSignalToNoise(frames: SnrFrame[], goal: number): FilterSignalToNoise[] {
  const byFilter = new Map<string, SnrFrame[]>();
  for (const f of frames) {
    if (f.rejected || !(f.exposureSec > 0)) continue;
    byFilter.set(f.filter, [...(byFilter.get(f.filter) ?? []), f]);
  }
  const out: FilterSignalToNoise[] = [];
  for (const [filter, list] of byFilter) {
    const measured = list.filter((f): f is SnrFrame & { snr: number } => f.snr !== null && Number.isFinite(f.snr) && f.snr > 0);
    const measuredSq = measured.reduce((s, f) => s + f.snr ** 2, 0);
    // What one second of this filter brings, by the median frame.
    const perSecond = median(measured.map(f => f.snr ** 2 / f.exposureSec));
    const unmeasuredSec = list.filter(f => !measured.includes(f as SnrFrame & { snr: number })).reduce((s, f) => s + f.exposureSec, 0);
    const total = measuredSq + (perSecond ?? 0) * unmeasuredSec;
    const snr = Math.sqrt(total);
    const hoursLeft = perSecond === null || perSecond <= 0 ? null : Math.max(0, (goal ** 2 - total) / perSecond / 3600);
    out.push({
      filter: filter === NO_FILTER ? null : filter,
      snr: round1(snr),
      goal,
      hoursLeft: hoursLeft === null ? null : round1(hoursLeft),
      frames: list.length,
      measuredFrames: measured.length,
      exposureSec: Math.round(list.reduce((s, f) => s + f.exposureSec, 0)),
      perHour: perSecond === null ? null : round1(perSecond * 3600),
    });
  }
  return out.sort((a, b) => (a.filter ?? '￿').localeCompare(b.filter ?? '￿'));
}

/** Nights between event-loop yields: each is one frame report, read from the stores. */
const NIGHTS_PER_SLICE = 4;

/**
 * The frames of some objects (an object and its variants), read from the library and Frame Analysis's store, never
 * from the frames themselves. A night's report says which frames are kept, by the same rule as the frame list, the
 * stacking export and the downloads (`isFrameKept`: the user's call, else not graded bad), and holds each one's
 * `target.snr`. Filter and exposure come from the saved headers, read with async I/O for any the cache lacks, so a
 * slow network share delays this caller and nobody else.
 */
export async function snrFrames(objectIds: string[]): Promise<SnrFrame[]> {
  const aliases = getFilterAliasMap();
  const out: SnrFrame[] = [];
  let sinceYield = 0;
  for (const objectId of objectIds) {
    const nights = [...new Set(listSubFrames(objectId).map(f => f.night))].sort();
    for (const night of nights) {
      if (++sinceYield > NIGHTS_PER_SLICE) {
        sinceYield = 0;
        await new Promise<void>(resolve => setImmediate(resolve));
      }
      const frames = buildSessionReport([objectId], night).frames;
      const headers = await readSubFrameHeaders(frames.map(f => f.path));
      for (const f of frames) {
        const header = headers.get(f.path);
        if (!header || header.exposureSec === null) continue;
        const snr = f.metrics?.target?.snr;
        out.push({
          filter: normalizeFilterName(header.rawFilter ?? null, aliases),
          exposureSec: header.exposureSec,
          snr: typeof snr === 'number' && Number.isFinite(snr) ? snr : null,
          rejected: !f.kept,
        });
      }
    }
  }
  return out;
}

const MEMO_MS = 60_000;
const memo = new Map<string, { at: number; generation: number; value: ObjectSignalToNoise }>();

/** The estimate for an object (and its variants). Kept a minute, and dropped as soon as Frame Analysis measures more. */
export async function objectSignalToNoise(objectId: string, ids: string[] = [objectId]): Promise<ObjectSignalToNoise> {
  const goal = snrGoal();
  const key = `${goal}|${ids.join(',')}`;
  const generation = frameAnalysisGeneration();
  const hit = memo.get(key);
  if (hit && hit.generation === generation && Date.now() - hit.at < MEMO_MS) return hit.value;
  const value = { objectId, goal, filters: estimateSignalToNoise(await snrFrames(ids), goal) };
  for (const [k, v] of memo) if (Date.now() - v.at >= MEMO_MS) memo.delete(k);
  memo.set(key, { at: Date.now(), generation, value });
  return value;
}
