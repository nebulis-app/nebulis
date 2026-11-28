import { bestSlotFor } from '../../lib/plannerNight';
import { DEFAULT_BLOCK_MINUTES, MIN_BLOCK_MINUTES, clampTime, minutesBetween, snapToGrid } from './scheduleGeometry';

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
  const FIVE = 5 * 60_000;
  const nowMs = input.nowMs ?? Date.now();
  const earliest = nowMs > windowStart.getTime() && nowMs < windowEnd.getTime()
    ? new Date(Math.ceil(nowMs / FIVE) * FIVE)
    : windowStart;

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
  // bestSlotFor falls back to the best overlapping slot when every free one is taken, because the Planner's own quick-add
  // can be dragged afterwards. Explore and the Wishlist have no timeline to drag on, so an overlap here is "no room",
  // not a silent double-booking.
  if (!slot || slot.clashes) return null;

  const start = clampTime(snapToGrid(slot.start), windowStart, windowEnd);
  const end = clampTime(new Date(start.getTime() + minutes * 60_000), windowStart, windowEnd);
  if (minutesBetween(start, end) < MIN_BLOCK_MINUTES) return null;
  return { start, end };
}

/** The most any one quick-added block runs, however large the goal: a block longer than this is a night's plan, not a quick add. */
const MAX_QUICK_BLOCK_MINUTES = 6 * 60;

/** The goal time still to go on the filter that needs the most, or null with no open goal. Takes the shape of
 *  ObjectIntegrationProgress without importing it, so this stays a plain module. */
export function remainingGoalSec(
  progress: { complete: boolean; filters: { remainingSec: number }[] } | undefined,
): number | null {
  if (!progress || progress.complete) return null;
  const most = Math.max(0, ...progress.filters.map(f => f.remainingSec));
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
