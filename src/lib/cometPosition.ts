/**
 * Where a comet or asteroid is at a given moment, from the hourly rows the planner received
 * (GET /planner/comets, `tonight`). Mirrors positionAt in server/lib/horizons.ts: linear between the two rows around
 * the instant, the short way round RA 0h.
 */
import type { CometEntry, EphemerisRow, PlannerTarget } from './api/planner';

export function positionAt(rows: readonly EphemerisRow[], at: Date): { ra: number; dec: number } | null {
  const t = at.getTime();
  for (let i = 0; i + 1 < rows.length; i++) {
    const a = new Date(rows[i].t).getTime();
    const b = new Date(rows[i + 1].t).getTime();
    if (t < a || t > b) continue;
    const f = b === a ? 0 : (t - a) / (b - a);
    let dRa = rows[i + 1].ra - rows[i].ra;
    if (dRa > 12) dRa -= 24;
    if (dRa < -12) dRa += 24;
    return { ra: (rows[i].ra + f * dRa + 24) % 24, dec: rows[i].dec + f * (rows[i + 1].dec - rows[i].dec) };
  }
  return null;
}

/**
 * Where a block's moving body is at the middle of the block's times, or null when the object is not a moving body
 * or the time is outside the rows (then the block keeps the position it has).
 */
export function bodyPositionFor(
  objectId: string,
  startTime: string,
  endTime: string,
  rowsById: ReadonlyMap<string, readonly EphemerisRow[]>,
): { ra: number; dec: number } | null {
  const rows = rowsById.get(objectId);
  if (!rows || rows.length === 0) return null;
  return positionAt(rows, new Date((new Date(startTime).getTime() + new Date(endTime).getTime()) / 2));
}

/** A block's object placed where a moving body is at the block's middle; anything else, or a time outside the rows, unchanged. */
export function placeMovingBody<T extends { objectId: string; ra: number; dec: number; startTime: string; endTime: string }>(
  block: T,
  rowsById: ReadonlyMap<string, readonly EphemerisRow[]>,
): T {
  const pos = bodyPositionFor(block.objectId, block.startTime, block.endTime, rowsById);
  return pos ? { ...block, ra: pos.ra, dec: pos.dec } : block;
}

/**
 * What a comet's card puts on the plan: tonight's target when it clears the floor, else one built from tonight's
 * highest position, so a low comet can still be scheduled by hand. Null with no position for tonight (the setting
 * is off, or Horizons did not answer). A built target is for the card only: it is not offered to Plan My Night.
 */
export function cometTarget(entry: CometEntry): PlannerTarget | null {
  if (entry.target) return entry.target;
  if (entry.tonight.length === 0) return null;
  const best = entry.tonight.reduce((a, b) => (b.alt > a.alt ? b : a));
  const { designation, label, kind, libraryObjectId } = entry.body;
  const type = kind === 'comet' ? 'Comet' : 'Asteroid';
  return {
    id: designation, ngcName: designation, name: label, type, typeCode: type, constellation: null,
    magnitude: best.mag, majorAxisArcmin: null, ra: best.ra, dec: best.dec,
    commonNames: label !== designation ? [label] : [], aliases: [],
    altNow: 0, azNow: 0, maxAlt: best.alt, maxAltTime: best.t, risesAt: null, setsAt: null,
    isInWishlist: false, isAlreadyImaged: libraryObjectId !== null, libraryObjectId,
  };
}

const squash = (s: string) => s.toLowerCase().replace(/\s+/g, '');

/** Whether the text names this comet exactly, so there is nothing to add. */
export function cometIs(entry: CometEntry, query: string): boolean {
  return [entry.body.designation, entry.body.label].some(name => squash(name) === squash(query));
}

/** Whether the planner's search box matches a comet's name or designation, ignoring case and spaces. */
export function cometMatches(entry: CometEntry, query: string): boolean {
  const wanted = squash(query);
  return squash(entry.body.designation).includes(wanted) || squash(entry.body.label).includes(wanted);
}
