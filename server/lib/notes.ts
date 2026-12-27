/**
 * Observation notes storage — SQLite backed.
 */
import { randomUUID } from 'crypto';
import SunCalc from 'suncalc';
import db from './db.js';
import { activeSiteTimeZone } from './siteTimeZone.js';
import { zonedDateTimeToUtc } from './timezone.js';

export interface ObservationNote {
  id: string;
  objectId: string;
  date: string;
  bortleClass: number | null;
  seeingRating: number | null;       // 1-5
  transparencyRating: number | null;  // 1-5
  moonPhase: string | null;
  moonIllumination: number | null;    // 0-100%
  equipment: string;
  notes: string;
  rating: number | null;              // 1-5 personal rating
  location: string;
  createdAt: string;
  updatedAt: string;
}

// Typed prepared statements — row shape flows through `.get()` / `.all()`.
// SQL trust boundary: enforced by notes CREATE TABLE in db.ts.
const stmts = {
  getAll: db.prepare<[], ObservationNote>('SELECT * FROM notes ORDER BY date DESC'),
  getByObject: db.prepare<[string], ObservationNote>('SELECT * FROM notes WHERE objectId = ? ORDER BY date DESC'),
  getByObjectAndDate: db.prepare<[string, string], ObservationNote>('SELECT * FROM notes WHERE objectId = ? AND date = ?'),
  getById: db.prepare<[string], ObservationNote>('SELECT * FROM notes WHERE id = ?'),
  insert: db.prepare(
    `INSERT INTO notes (id, objectId, date, bortleClass, seeingRating, transparencyRating,
     moonPhase, moonIllumination, equipment, notes, rating, location, createdAt, updatedAt)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ),
  update: db.prepare(
    `UPDATE notes SET objectId = ?, date = ?, bortleClass = ?, seeingRating = ?,
     transparencyRating = ?, moonPhase = ?, moonIllumination = ?, equipment = ?,
     notes = ?, rating = ?, location = ?, updatedAt = ? WHERE id = ?`
  ),
  setObject: db.prepare('UPDATE notes SET objectId = ? WHERE id = ?'),
  delete: db.prepare('DELETE FROM notes WHERE id = ?'),
};

export function getAllNotes(): ObservationNote[] {
  return stmts.getAll.all();
}

export function getNotesForObject(objectId: string): ObservationNote[] {
  return stmts.getByObject.all(objectId);
}

export function getNote(objectId: string, date: string): ObservationNote | undefined {
  return stmts.getByObjectAndDate.get(objectId, date);
}

export function getNoteById(id: string): ObservationNote | undefined {
  return stmts.getById.get(id);
}

export function createNote(data: Partial<ObservationNote> & { objectId: string; date: string }): ObservationNote {
  // Auto-calculate moon phase if date is provided
  let moonPhase = data.moonPhase || null;
  let moonIllumination = data.moonIllumination || null;
  // 22:00 at the site, not on the server's clock (UTC in Docker).
  let parsedDate: Date | null = null;
  if (data.date && data.date !== 'unknown') {
    try { parsedDate = zonedDateTimeToUtc(data.date, { hour: 22 }, activeSiteTimeZone()); } catch { parsedDate = null; }
  }
  if (parsedDate && !isNaN(parsedDate.getTime()) && (!moonPhase || !moonIllumination)) {
    const moonData = SunCalc.getMoonIllumination(parsedDate);
    moonIllumination = moonIllumination ?? Math.round(moonData.fraction * 100);
    moonPhase = moonPhase ?? getMoonPhaseName(moonData.phase);
  }

  const note: ObservationNote = {
    id: randomUUID(),
    objectId: data.objectId,
    date: data.date,
    bortleClass: data.bortleClass ?? null,
    seeingRating: data.seeingRating ?? null,
    transparencyRating: data.transparencyRating ?? null,
    moonPhase,
    moonIllumination,
    equipment: data.equipment || '',
    notes: data.notes || '',
    rating: data.rating ?? null,
    location: data.location || '',
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  stmts.insert.run(
    note.id, note.objectId, note.date, note.bortleClass, note.seeingRating,
    note.transparencyRating, note.moonPhase, note.moonIllumination,
    note.equipment, note.notes, note.rating, note.location,
    note.createdAt, note.updatedAt
  );

  return note;
}

export function updateNote(id: string, data: Partial<ObservationNote>): ObservationNote | null {
  const existing = stmts.getById.get(id);
  if (!existing) return null;

  const updated: ObservationNote = {
    ...existing,
    ...data,
    id: existing.id,
    createdAt: existing.createdAt,
    updatedAt: new Date().toISOString(),
  };

  stmts.update.run(
    updated.objectId, updated.date, updated.bortleClass, updated.seeingRating,
    updated.transparencyRating, updated.moonPhase, updated.moonIllumination,
    updated.equipment, updated.notes, updated.rating, updated.location,
    updated.updatedAt, updated.id
  );

  return updated;
}

/**
 * The one way two texts for the same night become one: the added text goes after the existing one, a blank line apart.
 * Text that is already there as whole paragraphs is not repeated, so a resent request changes nothing. Words that only
 * appear inside a longer line are a different note and are kept.
 */
export function joinNoteText(existing: string, added: string): string {
  const unify = (text: string) => text.replace(/\r\n/g, '\n').trim();
  if (!unify(added)) return existing;
  if (!unify(existing)) return added;
  if (`\n\n${unify(existing)}\n\n`.includes(`\n\n${unify(added)}\n\n`)) return existing;
  return `${existing}\n\n${added}`;
}

/** Add text to a night's note, creating the note when the night has none. */
export function appendNote(objectId: string, date: string, text: string): void {
  const existing = getNote(objectId, date);
  if (!existing) {
    createNote({ objectId, date, notes: text });
    return;
  }
  const notes = joinNoteText(existing.notes, text);
  if (notes !== existing.notes) updateNote(existing.id, { notes });
}

/**
 * Give a night's note to another object. Returns false when the night has no note.
 *
 * An object has one note per night. When the target already has one, the text is joined onto it the way a merge does
 * (`rekeyLibraryObject`), and the fields the target left empty are filled in. A field both set keeps the target's value.
 */
export function moveNote(fromObjectId: string, date: string, toObjectId: string): boolean {
  const from = getNote(fromObjectId, date);
  if (!from) return false;
  const to = getNote(toObjectId, date);
  if (!to) {
    stmts.setObject.run(toObjectId, from.id);
    return true;
  }
  updateNote(to.id, {
    notes: joinNoteText(to.notes, from.notes),
    bortleClass: to.bortleClass ?? from.bortleClass,
    seeingRating: to.seeingRating ?? from.seeingRating,
    transparencyRating: to.transparencyRating ?? from.transparencyRating,
    moonPhase: to.moonPhase ?? from.moonPhase,
    moonIllumination: to.moonIllumination ?? from.moonIllumination,
    equipment: to.equipment || from.equipment,
    rating: to.rating ?? from.rating,
    location: to.location || from.location,
  });
  deleteNote(from.id);
  return true;
}

export function deleteNote(id: string): boolean {
  const result = stmts.delete.run(id);
  return result.changes > 0;
}

function getMoonPhaseName(phase: number): string {
  if (phase < 0.03 || phase > 0.97) return 'New Moon';
  if (phase < 0.22) return 'Waxing Crescent';
  if (phase < 0.28) return 'First Quarter';
  if (phase < 0.47) return 'Waxing Gibbous';
  if (phase < 0.53) return 'Full Moon';
  if (phase < 0.72) return 'Waning Gibbous';
  if (phase < 0.78) return 'Last Quarter';
  return 'Waning Crescent';
}
