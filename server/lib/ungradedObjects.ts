/**
 * Which library objects get no sub-frame grades: not measured, ranked, queued or counted in trends.
 *
 * Two kinds. The Sun, Moon and planets have no stars (`discTargets.ts`). Star Trails, Milky Way and Meteors are wide
 * landscape captures: the deep sky tests read their ground as a blocked view and their trails as stretched stars.
 *
 * Only grading belongs here. What holds for the discs alone (no stacking, goals or integration time) stays on
 * `isDiscTarget`.
 */
import db from './db.js';
import { isDiscTarget } from './discTargets.js';

/** `libraryObjects.objectType` of the wide captures (`library/seestarWideCapture.ts`, `library/dwarfStartrails.ts`). */
const WIDE_CAPTURE_TYPES: readonly string[] = ['Star Trails', 'Milky Way', 'Meteors'];
const TYPE_LIST = WIDE_CAPTURE_TYPES.map(t => `'${t}'`).join(', ');

const typeStmt = db.prepare<[string], { objectType: string | null }>('SELECT objectType FROM libraryObjects WHERE objectId = ?');

export function isUngradedObject(objectId: string): boolean {
  return isDiscTarget(objectId) || WIDE_CAPTURE_TYPES.includes(typeStmt.get(objectId)?.objectType ?? '');
}

// A SQLite function may not run a query of its own, so the type test is written into the SQL below.
db.function('isDiscTarget', { deterministic: true }, (objectId: unknown) => (typeof objectId === 'string' && isDiscTarget(objectId) ? 1 : 0));

/** The same rule as a SQL condition on a `libraryFiles` row. `alias` is that table's name in the query. */
export const gradedFileSql = (alias: string): string => `NOT isDiscTarget(${alias}.objectId)
  AND NOT EXISTS (SELECT 1 FROM libraryObjects o WHERE o.objectId = ${alias}.objectId AND o.objectType IN (${TYPE_LIST}))`;
