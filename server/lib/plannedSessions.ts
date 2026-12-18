/**
 * Planned imaging sessions for the planner timeline. SQLite backed.
 *
 * Single-device install (no per-user partitioning yet). When the app gains
 * multi-user planning, add `userId` and filter every query by it.
 */
import db from './db.js';
import { getProfileById } from './telescopes.js';
import type { FilterBand } from './moonProximity.js';

export interface PlannedSession {
  id: number;
  objectId: string;
  objectName: string;
  ra: number;
  dec: number;
  startTime: string; // ISO 8601 UTC
  endTime: string;   // ISO 8601 UTC
  notes: string;
  /** JSON-serialized mosaic framing (cols/rows/overlap/rotation) built for
   *  this scheduled block in the Framing & Mosaic planner, or null if the
   *  user never saved one. Opaque to this module; see FramingModal.tsx. */
  framingSetup: string | null;
  /** What the block will be shot through, for the Moon check. Null = not set
   *  (checked as broadband). */
  filterBand: FilterBand | null;
  /** The filter picked for the block ("D2", "Ha"), or null. */
  filter: string | null;
  /** 1 when the user marked this block as deliberately skipped, else 0. */
  skipped: number;
  /** The telescope profile that will shoot this block, or null. */
  telescopeId: string | null;
  /** Sub exposure in seconds, for sending the block to a telescope. */
  exposureSec: number | null;
  /** Camera gain, for sending the block to a telescope. */
  gain: number | null;
  /** The DWARF shooting schedule this block was last sent in, or null. */
  dwarfScheduleId: string | null;
  /** When it was last sent (ISO). */
  dwarfExportedAt: string | null;
  /** Hash of the task as it was sent, so an edit since then shows as unsent. */
  dwarfExportHash: string | null;
  createdAt: string;
  updatedAt: string;
}

/** Capture settings that can be patched to NULL (cleared). */
export interface CaptureSettingsPatch {
  telescopeId?: string | null;
  exposureSec?: number | null;
  gain?: number | null;
}

export interface PlannedSessionInput {
  objectId: string;
  objectName: string;
  ra: number;
  dec: number;
  startTime: string;
  endTime: string;
  notes?: string;
  filterBand?: FilterBand | null;
  filter?: string | null;
  /** The telescope profile that will shoot the block. */
  telescopeId?: string | null;
}

const stmts = {
  getAll: db.prepare<[], PlannedSession>('SELECT * FROM plannedSessions ORDER BY startTime ASC'),
  // Range query: every session that overlaps the [from, to) window. Two
  // sessions overlap iff start < to AND end > from.
  getRange: db.prepare<[string, string], PlannedSession>(
    'SELECT * FROM plannedSessions WHERE startTime < ? AND endTime > ? ORDER BY startTime ASC',
  ),
  getById: db.prepare<[number], PlannedSession>('SELECT * FROM plannedSessions WHERE id = ?'),
  insert: db.prepare(
    `INSERT INTO plannedSessions (objectId, objectName, ra, dec, startTime, endTime, notes, filterBand, filter)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  ),
  update: db.prepare(
    `UPDATE plannedSessions
       SET startTime    = COALESCE(?, startTime),
           endTime      = COALESCE(?, endTime),
           notes        = COALESCE(?, notes),
           framingSetup = COALESCE(?, framingSetup),
           skipped      = COALESCE(?, skipped),
           updatedAt    = datetime('now')
     WHERE id = ?`,
  ),
  // Separate from `update`: its COALESCEs cannot set a column back to NULL.
  setFilterBand: db.prepare(`UPDATE plannedSessions SET filterBand = ?, updatedAt = datetime('now') WHERE id = ?`),
  setFilter: db.prepare(`UPDATE plannedSessions SET filter = ?, updatedAt = datetime('now') WHERE id = ?`),
  setPosition: db.prepare(
    `UPDATE plannedSessions SET ra = COALESCE(?, ra), dec = COALESCE(?, dec), updatedAt = datetime('now') WHERE id = ?`,
  ),
  setTelescope: db.prepare(`UPDATE plannedSessions SET telescopeId = ?, updatedAt = datetime('now') WHERE id = ?`),
  setExposure: db.prepare(`UPDATE plannedSessions SET exposureSec = ?, updatedAt = datetime('now') WHERE id = ?`),
  setGain: db.prepare(`UPDATE plannedSessions SET gain = ?, updatedAt = datetime('now') WHERE id = ?`),
  // Not touching updatedAt: recording a send is not an edit of the block.
  markExported: db.prepare(
    'UPDATE plannedSessions SET telescopeId = ?, dwarfScheduleId = ?, dwarfExportedAt = ?, dwarfExportHash = ? WHERE id = ?',
  ),
  // Only fills what is empty. Not touching updatedAt, like markExported.
  fillCapture: db.prepare(
    'UPDATE plannedSessions SET exposureSec = COALESCE(exposureSec, ?), gain = COALESCE(gain, ?) WHERE id = ?',
  ),
  delete: db.prepare('DELETE FROM plannedSessions WHERE id = ?'),
};

export function getAll(): PlannedSession[] {
  return stmts.getAll.all();
}

/** All sessions whose time range overlaps [from, to). */
export function getInRange(from: string, to: string): PlannedSession[] {
  return stmts.getRange.all(canonicalizeIso(to), canonicalizeIso(from));
}

export function getById(id: number): PlannedSession | undefined {
  return stmts.getById.get(id);
}

/**
 * Normalize any valid ISO-8601 instant to the canonical millisecond-precision
 * UTC form (e.g. "2026-06-12T03:00:00.000Z"). Clients differ on precision:
 * web and iOS always send fractional seconds, but Android's ISO_INSTANT drops
 * them when milliseconds are zero (which is nearly always, since times snap to
 * the 10-minute grid). The range query compares startTime/endTime as strings in
 * SQL, and "…00Z" sorts AFTER "…00.500Z" lexicographically even though it is
 * temporally earlier. Canonicalizing on every write makes stored values
 * byte-comparable regardless of which client wrote them, so range/order queries
 * stay correct. Any future edit heals a legacy row for free.
 */
function canonicalizeIso(iso: string): string {
  return new Date(iso).toISOString();
}

export function create(input: PlannedSessionInput): PlannedSession {
  const result = stmts.insert.run(
    input.objectId,
    input.objectName,
    input.ra,
    input.dec,
    canonicalizeIso(input.startTime),
    canonicalizeIso(input.endTime),
    input.notes ?? '',
    input.filterBand ?? null,
    input.filter?.trim() || null,
  );
  const id = Number(result.lastInsertRowid);
  if (input.telescopeId) stmts.setTelescope.run(input.telescopeId, id);
  const row = stmts.getById.get(id);
  if (!row) throw new Error('[plannedSessions] insert succeeded but row not found');
  return row;
}

export function update(
  id: number,
  patch: Partial<Pick<PlannedSession, 'startTime' | 'endTime' | 'notes' | 'framingSetup' | 'filterBand' | 'filter' | 'ra' | 'dec'>>
    & CaptureSettingsPatch & { skipped?: boolean },
): PlannedSession | null {
  const existing = stmts.getById.get(id);
  if (!existing) return null;
  stmts.update.run(
    patch.startTime != null ? canonicalizeIso(patch.startTime) : null,
    patch.endTime != null ? canonicalizeIso(patch.endTime) : null,
    patch.notes ?? null,
    patch.framingSetup ?? null,
    patch.skipped === undefined ? null : patch.skipped ? 1 : 0,
    id,
  );
  if (patch.filterBand !== undefined) stmts.setFilterBand.run(patch.filterBand, id);
  if (patch.filter !== undefined) stmts.setFilter.run(patch.filter?.trim() || null, id);
  if (patch.ra !== undefined || patch.dec !== undefined) stmts.setPosition.run(patch.ra ?? null, patch.dec ?? null, id);
  if (patch.telescopeId !== undefined) stmts.setTelescope.run(patch.telescopeId || null, id);
  if (patch.exposureSec !== undefined) stmts.setExposure.run(patch.exposureSec, id);
  if (patch.gain !== undefined) stmts.setGain.run(patch.gain, id);
  return stmts.getById.get(id) ?? null;
}

/** Record that these blocks were sent to a telescope's shooting schedule. */
export function markExported(
  entries: Array<{ id: number; hash: string }>,
  telescopeId: string,
  scheduleId: string,
  at: string = new Date().toISOString(),
): void {
  const tx = db.transaction(() => {
    for (const e of entries) stmts.markExported.run(telescopeId, scheduleId, at, e.hash, e.id);
  });
  tx();
}

/** Give blocks the exposure and gain they were sent with, where they had none of their own. */
export function fillCaptureSettings(entries: Array<{ id: number; exposureSec: number; gain: number }>): void {
  db.transaction(() => {
    for (const e of entries) stmts.fillCapture.run(e.exposureSec, e.gain, e.id);
  })();
}

/** Run several planner writes as one: all of them, or none if one throws. */
export function inTransaction<T>(fn: () => T): T {
  return db.transaction(fn)();
}

/**
 * The ids of these blocks that `telescopeId` may shoot: its own, and the ones planned for no telescope. A block whose telescope has
 * since been deleted or archived counts as planned for none.
 */
export function idsRunnableOn(ids: number[], telescopeId: string): number[] {
  return ids.filter(id => {
    const owner = stmts.getById.get(id)?.telescopeId;
    if (!owner || owner === telescopeId) return true;
    const profile = getProfileById(owner);
    return !profile || Boolean(profile.archivedAt);
  });
}

/** The blocks last sent to a telescope in this schedule. */
export function getExportedIn(telescopeId: string, scheduleId: string): PlannedSession[] {
  return db.prepare<[string, string], PlannedSession>(
    'SELECT * FROM plannedSessions WHERE telescopeId = ? AND dwarfScheduleId = ? ORDER BY startTime ASC',
  ).all(telescopeId, scheduleId);
}

/** Forget a schedule that was deleted from the telescope. */
export function clearExport(scheduleId: string): number {
  return db.prepare(
    'UPDATE plannedSessions SET dwarfScheduleId = NULL, dwarfExportedAt = NULL, dwarfExportHash = NULL WHERE dwarfScheduleId = ?',
  ).run(scheduleId).changes;
}

export function remove(id: number): boolean {
  return stmts.delete.run(id).changes > 0;
}
