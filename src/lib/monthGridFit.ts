/**
 * How the Observations month is fitted to the window: how tall it is, how many entries a day shows, and whether an
 * entry has room for its second line (the time). Sizes are at a 16px root; the page scales them with its own.
 */

/** A day's own chrome: padding and border, the date line and "+N more". */
const CELL_CHROME = 52;
/** An entry on two lines and on one, each with the gap below it. */
const FULL_ENTRY = 45;
const COMPACT_ENTRY = 22;
/** Room for two one-line entries and "+N more". Below this the page scrolls instead. */
const MIN_ROW = CELL_CHROME + 2 * COMPACT_ENTRY;

export interface MonthFit {
  height: number;
  perDay: number;
  /** Entries on one line, without the time. */
  compact: boolean;
}

export function fitMonth(freeHeight: number, weeks: number, rootPx = 16): MonthFit {
  const scale = rootPx / 16;
  const row = Math.max(Math.ceil(MIN_ROW * scale), Math.floor(freeHeight / weeks));
  const room = row / scale - CELL_CHROME;
  const full = Math.floor(room / FULL_ENTRY);
  const compact = full < 2;
  return { height: row * weeks, perDay: compact ? Math.floor(room / COMPACT_ENTRY) : full, compact };
}

/** What a day shows and what goes behind "+N more": nights first, then plans that came to nothing. */
export function splitDay<O, P>(observations: readonly O[], plans: readonly P[], perDay: number) {
  const plansShown = Math.max(0, perDay - observations.length);
  return {
    observations: observations.slice(0, perDay),
    plans: plans.slice(0, plansShown),
    hiddenObservations: observations.slice(perDay),
    hiddenPlans: plans.slice(plansShown),
  };
}
