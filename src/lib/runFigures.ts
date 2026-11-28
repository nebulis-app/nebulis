/**
 * The figures that say how a run is going beyond the frame count: how many frames are being thrown away, whether the battery lasts until
 * the run has to end, and how far the object is toward its integration goal. Pure, so the rules are tested without a telescope.
 */
import { outlastsNight, type Outlast } from './sessionForecast';
import type { FilterRemaining } from './api/library';

export type DropTone = 'ok' | 'watch' | 'bad';

/** Fewer frames than this say nothing about a rate: two dropped out of eight is not a trend. */
const MIN_FRAMES_FOR_RATE = 10;
const WATCH_SHARE = 0.15;
const BAD_SHARE = 0.4;

/** The share of frames thrown away, with how worried to be. Null until there are enough frames to say. */
export function dropShare(stacked: number | null, dropped: number | null): { dropped: number; total: number; percent: number; tone: DropTone } | null {
  if (stacked === null || dropped === null) return null;
  const total = stacked + dropped;
  if (total < MIN_FRAMES_FOR_RATE) return null;
  const share = dropped / total;
  return { dropped, total, percent: Math.round(share * 100), tone: share >= BAD_SHARE ? 'bad' : share >= WATCH_SHARE ? 'watch' : 'ok' };
}

/** Seconds gathered toward the goals of every filter, of the seconds the goals ask for. Null when the object has no goal. */
export function goalProgress(filters: readonly FilterRemaining[] | undefined): { doneSec: number; goalSec: number; fraction: number } | null {
  if (!filters || filters.length === 0) return null;
  const goalSec = filters.reduce((sum, f) => sum + Math.max(0, f.goalSec), 0);
  if (goalSec <= 0) return null;
  const doneSec = filters.reduce((sum, f) => sum + Math.min(Math.max(0, f.goalSec), Math.max(0, f.goalSec - f.remainingSec)), 0);
  return { doneSec, goalSec, fraction: Math.min(1, doneSec / goalSec) };
}

/** When a run has to end: the target sinking below the limit, or the end of the night, whichever comes first. */
export function runEndsAt(dropsAtMs: number | null, nightEndMs: number | null): number | null {
  if (dropsAtMs !== null && nightEndMs !== null) return Math.min(dropsAtMs, nightEndMs);
  return dropsAtMs ?? nightEndMs;
}

/** Whether the battery lasts until the run has to end. Charging has no limit, so it says nothing. */
export function batteryVerdict(input: { charging: boolean | null; minutesLeft: number | null; readAtMs: number; endsAtMs: number | null }): Outlast | { kind: 'charging' } {
  if (input.charging === true) return { kind: 'charging' };
  return outlastsNight(input.minutesLeft, input.readAtMs, input.endsAtMs);
}
