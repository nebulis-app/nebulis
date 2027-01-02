/**
 * The nights ahead as one list: the two-week chance from the ensembles beside the detail the forecast has for the first
 * few nights. The list and the header's "Next good night" read the same rows, so they cannot disagree.
 */
import type { NightRating, OutlookNight } from './api/planner';

/** A night at or above this is worth setting up for (the "Good" band). */
export const GOOD_NIGHT_SCORE = 55;

export interface NightRow {
  date: string;
  /** Share of model runs giving a clear night, 0-1. Null when the outlook does not cover it. */
  chance: number | null;
  moonIllumination: number | null;
  outlook: OutlookNight | null;
  /** The forecast's detail, for the first nights only. */
  rating: NightRating | null;
  /** The clear hours and the chance contradict each other, so the night gets no score and no word. */
  contradicts: boolean;
}

export function contradiction(rating: Pick<NightRating, 'clearHours'> | null, outlook: OutlookNight | null): boolean {
  if (rating?.clearHours === undefined || outlook?.clearProbability == null) return false;
  // A night with under 3 dark hours is clear when all of them are.
  const enough = rating.clearHours >= Math.min(3, outlook.darkHours);
  return enough ? outlook.clearProbability <= 0.3 : outlook.clearProbability >= 0.6;
}

export function nightRows(ratings: NightRating[], outlook: OutlookNight[], fromKey: string): NightRow[] {
  const byDate = new Map(ratings.map(r => [r.date, r]));
  const odds = new Map(outlook.map(n => [n.date, n]));
  return [...new Set([...byDate.keys(), ...odds.keys()])]
    .filter(date => date >= fromKey)
    .sort()
    .slice(0, 15)
    .map((date) => {
      const rating = byDate.get(date) ?? null, night = odds.get(date) ?? null;
      return {
        date, rating, outlook: night,
        chance: night?.clearProbability ?? null,
        moonIllumination: night?.moonIllumination ?? null,
        contradicts: contradiction(rating, night),
      };
    });
}

/** Whether the list rates this night Good or better. */
export const isGoodNight = (row: NightRow): boolean => !row.contradicts && (row.rating?.score ?? 0) >= GOOD_NIGHT_SCORE;

/** The first night after `afterKey` that the list rates Good or better. */
export function nextGoodNight(rows: NightRow[], afterKey: string): NightRow | null {
  return rows.find(r => r.date > afterKey && isGoodNight(r)) ?? null;
}
