/**
 * A rig's maintenance log: dated entries for what was done to it (cleaning, collimation, a filter or camera changed,
 * rebalancing). They are drawn on the rig's trends (rigTrends.ts), so the effect of an intervention shows.
 */
import { randomUUID } from 'crypto';
import db from './db.js';
import { isPlausibleCalendarDate } from './telescopeFiles.js';
import { MAINTENANCE_KINDS, type MaintenanceBody, type MaintenanceKind } from './telescopeMaintenanceSchemas.js';

export { MAINTENANCE_KINDS, MaintenanceBodySchema, MaintenancePatchSchema, type MaintenanceBody, type MaintenanceKind } from './telescopeMaintenanceSchemas.js';

export interface MaintenanceEntry {
  id: string;
  telescopeId: string;
  date: string;
  kind: MaintenanceKind;
  note: string;
  /** The night the entry was written from, when it was. */
  night: string | null;
  createdAt: string;
}

interface Row {
  id: string; profileId: string; date: string; kind: string; note: string; night: string | null; createdAt: string;
}

const stmts = {
  list: db.prepare<[string], Row>('SELECT * FROM telescopeMaintenance WHERE profileId = ? ORDER BY date DESC, createdAt DESC'),
  get: db.prepare<[string], Row>('SELECT * FROM telescopeMaintenance WHERE id = ?'),
  insert: db.prepare('INSERT INTO telescopeMaintenance (id, profileId, date, kind, note, night, createdAt) VALUES (?, ?, ?, ?, ?, ?, ?)'),
  update: db.prepare('UPDATE telescopeMaintenance SET date = ?, kind = ?, note = ?, night = ? WHERE id = ?'),
  delete: db.prepare('DELETE FROM telescopeMaintenance WHERE id = ?'),
};

function toEntry(r: Row): MaintenanceEntry {
  const kind = (MAINTENANCE_KINDS as readonly string[]).includes(r.kind) ? r.kind as MaintenanceKind : 'other';
  return { id: r.id, telescopeId: r.profileId, date: r.date, kind, note: r.note, night: r.night, createdAt: r.createdAt };
}

/** The telescope's entries, newest first. */
export function listMaintenance(telescopeId: string): MaintenanceEntry[] {
  return stmts.list.all(telescopeId).map(toEntry);
}

export function getMaintenance(id: string): MaintenanceEntry | null {
  const row = stmts.get.get(id);
  return row ? toEntry(row) : null;
}

/** Whether a request writes a day that does not exist. A stored one sent back unchanged passes, so an older bad entry can still be edited. */
export function hasImpossibleDay(sent: Partial<MaintenanceBody>, stored?: MaintenanceEntry): boolean {
  const impossible = (day: string | null | undefined, was: string | null | undefined) => day != null && day !== was && !isPlausibleCalendarDate(day);
  return impossible(sent.date, stored?.date) || impossible(sent.night, stored?.night);
}

export function addMaintenance(telescopeId: string, body: MaintenanceBody, now = new Date()): MaintenanceEntry {
  const id = randomUUID();
  stmts.insert.run(id, telescopeId, body.date, body.kind, body.note.trim(), body.night ?? null, now.toISOString());
  return getMaintenance(id)!;
}

/** Null when there is no such entry. Fields left out keep their value. */
export function updateMaintenance(id: string, patch: Partial<MaintenanceBody>): MaintenanceEntry | null {
  const existing = getMaintenance(id);
  if (!existing) return null;
  stmts.update.run(
    patch.date ?? existing.date,
    patch.kind ?? existing.kind,
    patch.note !== undefined ? patch.note.trim() : existing.note,
    patch.night !== undefined ? patch.night : existing.night,
    id,
  );
  return getMaintenance(id);
}

export function deleteMaintenance(id: string): boolean {
  return stmts.delete.run(id).changes > 0;
}
