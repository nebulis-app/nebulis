/** What a night still needs, for the one filled button in its banner. */
/** `export` stands in for `stack` when stacking in Nebulis is turned off. */
export type NightStep = 'sync' | 'review' | 'stack' | 'export';

/**
 * Below this share of what the telescope stacked, the night counts as partly synced. A few missing frames are mostly ones
 * deleted on purpose, and asking for those again on every visit would be wrong.
 */
const PARTLY_SYNCED_BELOW = 0.9;

export const isPartlySynced = (inLibrary: number, stacked: number | null | undefined): boolean =>
  inLibrary > 0 && !!stacked && inLibrary < stacked * PARTLY_SYNCED_BELOW;

/**
 * The next step, or null when there is none to offer or it is not known yet. A night with no sub-frames gets none: many
 * telescopes never saved them, so there may be nothing to get.
 */
export function nightNextStep({ inLibrary, stacked, toReview, canStack, telescopeOnline }: {
  inLibrary: number;
  stacked: number | null | undefined;
  /** Null while the review is being read. */
  toReview: number | null;
  canStack: boolean;
  telescopeOnline: boolean;
}): NightStep | null {
  if (inLibrary === 0) return null;
  if (telescopeOnline && isPartlySynced(inLibrary, stacked)) return 'sync';
  if (toReview === null) return null;
  if (toReview > 0) return 'review';
  return canStack ? 'stack' : null;
}

/** The nights beside one, from a list in any order. `index` counts from 1, the oldest first. */
export function neighborNights(dates: readonly string[], date: string): { previous: string | null; next: string | null; index: number; total: number } | null {
  const nights = [...new Set(dates.filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)))].sort((a, b) => a.localeCompare(b));
  const at = nights.indexOf(date);
  if (at < 0) return null;
  return { previous: nights[at - 1] ?? null, next: nights[at + 1] ?? null, index: at + 1, total: nights.length };
}
