/**
 * Planning after dark: what is left of tonight. Before dark, after dawn and for any other night everything here answers for
 * the whole night, so a page can ask without knowing which case it is in.
 */
const FIVE_MIN_MS = 5 * 60_000;

/** A target with less time than this before it sets, or before dawn, is not worth setting up for. */
const MIN_TIME_LEFT_MS = 60 * 60_000;

/** When the part of the night still ahead begins: the next five minutes once it is dark, else the start of the night. */
export function nightLeftFrom(start: number, end: number, now: number): number {
  return now > start && now < end ? Math.min(end, Math.ceil(now / FIVE_MIN_MS) * FIVE_MIN_MS) : start;
}

/**
 * Tonight's targets from here on. Before dark that is all of them. Once it is dark, what has set or is about to drops out,
 * so after midnight the list is not led by what was best eight hours ago.
 */
export function targetsStillUp<T extends { setsAt: string | null }>(targets: T[], now: number, dark: { start: number; end: number } | null): T[] {
  if (!dark || now < dark.start || now >= dark.end) return targets;
  const need = Math.min(MIN_TIME_LEFT_MS, dark.end - now);
  return targets.filter(target => !target.setsAt || Date.parse(target.setsAt) - now >= need);
}

/** The same rule for a list that is searched as well: what has set goes to the end instead of vanishing. The ranking is untouched. */
export function stillUpFirst<T extends { setsAt: string | null }>(targets: T[], now: number, dark: { start: number; end: number } | null): T[] {
  const up = targetsStillUp(targets, now, dark);
  if (up.length === targets.length) return targets;
  const isUp = new Set(up);
  return [...up, ...targets.filter(target => !isUp.has(target))];
}

/** When a target past its highest point stops being up, to say in place of a peak that is over. Null before the peak. */
export function upUntil(target: { maxAltTime: string | null; setsAt: string | null }, now: number): Date | null {
  if (!target.maxAltTime || !target.setsAt || Date.parse(target.maxAltTime) >= now) return null;
  const sets = new Date(target.setsAt);
  return sets.getTime() > now ? sets : null;
}
