import { bestSlotFor } from '../../lib/plannerNight';
import { nightLeftFrom } from '../../lib/tonightLeft';
import { DEFAULT_BLOCK_MINUTES, MIN_BLOCK_MINUTES, SNAP_MINUTES, clampTime, minutesBetween, snapToGrid } from './scheduleGeometry';

export interface PlanSlotInput {
  /** Decimal hours. */
  ra: number;
  /** Decimal degrees. */
  dec: number;
  lat: number;
  lon: number;
  /** The night's dark window, as ISO strings from the planner. */
  nightStart: string;
  nightEnd: string;
  /** Blocks already on the night, as epoch milliseconds. */
  busy: { start: number; end: number }[];
  moonIllumination?: number;
  /** Defaults to now. A night that has already begun is planned from the next five minutes. */
  nowMs?: number;
  /** Block length. Defaults to DEFAULT_BLOCK_MINUTES. */
  durationMinutes?: number;
}

/**
 * The one answer to "where does a default-length block for this object go
 * tonight": the highest free point in the dark window, no earlier than now,
 * worked around whatever is already planned, or null when nothing free fits.
 *
 * Both Plan tonight (Discover) and the Wishlist's Plan tonight call this, so
 * the two can never disagree about where they put a block.
 */
export function findDefaultBlock(input: PlanSlotInput): { start: Date; end: Date } | null {
  const windowStart = new Date(input.nightStart);
  const windowEnd = new Date(input.nightEnd);
  const earliest = new Date(nightLeftFrom(windowStart.getTime(), windowEnd.getTime(), input.nowMs ?? Date.now()));

  const minutes = input.durationMinutes ?? DEFAULT_BLOCK_MINUTES;
  const slot = bestSlotFor({
    ra: input.ra,
    dec: input.dec,
    lat: input.lat,
    lon: input.lon,
    windowStart: earliest,
    windowEnd,
    durationMinutes: minutes,
    busy: input.busy,
    moonIllumination: input.moonIllumination,
  });
  // bestSlotFor falls back to the best overlapping slot when every free one is taken, which here is "no room",
  // not a silent double-booking.
  if (!slot || slot.clashes) return null;

  const start = clampTime(snapToGrid(slot.start), windowStart, windowEnd);
  const end = clampTime(new Date(start.getTime() + minutes * 60_000), windowStart, windowEnd);
  if (minutesBetween(start, end) < MIN_BLOCK_MINUTES) return null;
  return { start, end };
}

/** Lengths to try, longest first: a late target takes what free time there is instead of none. */
const SHORTER_BLOCKS = [DEFAULT_BLOCK_MINUTES, 60, 45, 30];

export type PlacedBlock = { ok: true; start: Date; end: Date } | { ok: false; reason: 'full' | 'down' };

/**
 * Where the Planner's plus button puts a target: the best free time still ahead, in a shorter block when the usual length
 * does not fit. It never lands on a target already there. `full` when no free time is left, `down` when the target is
 * under the horizon for the rest of the night.
 */
export function placeBlock(input: Omit<PlanSlotInput, 'durationMinutes'>): PlacedBlock {
  const start = new Date(input.nightStart).getTime();
  const windowEnd = new Date(input.nightEnd);
  const grid = SNAP_MINUTES * 60_000;
  // On the timeline's grid from the start, so a found slot needs no rounding that could push it into its neighbor.
  const windowStart = new Date(Math.ceil(nightLeftFrom(start, windowEnd.getTime(), input.nowMs ?? Date.now()) / grid) * grid);
  const search = (durationMinutes: number, busy: PlanSlotInput['busy']) =>
    bestSlotFor({ ra: input.ra, dec: input.dec, lat: input.lat, lon: input.lon, windowStart, windowEnd, durationMinutes, busy, stepMinutes: SNAP_MINUTES, moonIllumination: input.moonIllumination });
  let everUp = false;
  for (const minutes of SHORTER_BLOCKS) {
    const free = search(minutes, input.busy);
    if (free && !free.clashes && free.meanAlt > 0) return { ok: true, start: free.start, end: free.end };
    everUp ||= (search(minutes, [])?.meanAlt ?? 0) > 0;
  }
  return { ok: false, reason: everUp || windowEnd.getTime() - windowStart.getTime() < SHORTER_BLOCKS[SHORTER_BLOCKS.length - 1] * 60_000 ? 'full' : 'down' };
}

/** The most any one quick-added block runs, however large the goal: a block longer than this is a night's plan, not a quick add. */
const MAX_QUICK_BLOCK_MINUTES = 6 * 60;

/** The goal time still to go on the filter that needs the most (over all panels of a mosaic), or null with no open goal. Takes the shape of
 *  ObjectIntegrationProgress without importing it, so this stays a plain module. */
export function remainingGoalSec(
  progress: { complete: boolean; filters: { remainingSec: number; panels?: number }[] } | undefined,
): number | null {
  if (!progress || progress.complete) return null;
  const most = Math.max(0, ...progress.filters.map(f => f.remainingSec * (f.panels ?? 1)));
  return most > 0 ? most : null;
}

/**
 * How long a quick-added block should be: what the object's goal still needs (rounded to 15 minutes, at least the
 * minimum block, at most six hours and never more than the night has), or the default 90 minutes with no goal.
 */
export function blockMinutesFor(remainingSec: number | null | undefined, windowMinutes: number): number {
  if (!remainingSec || remainingSec <= 0) return Math.min(DEFAULT_BLOCK_MINUTES, Math.max(MIN_BLOCK_MINUTES, windowMinutes));
  const wanted = Math.round(remainingSec / 60 / 15) * 15;
  return Math.max(MIN_BLOCK_MINUTES, Math.min(wanted, MAX_QUICK_BLOCK_MINUTES, Math.floor(windowMinutes)));
}
