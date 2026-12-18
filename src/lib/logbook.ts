/**
 * The rules of a night's logbook, pure so the night page, the object's Nights tab and the Logbook page share them.
 */
import type { JournalEntry } from './api/journal';
import type { ObservationSummary } from './api/observations';
import { formatClock } from './formatLocale';
import { NIGHT_ROLLOVER_HOUR, localDateKey, plannerDateKeyForInstant } from './nightWindow';

/** The query keys every logbook list sits under, so a change anywhere refreshes them all. */
export const JOURNAL_QUERY_KEY = ['journal'] as const;


function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return localDateKey(new Date(y, m - 1, d + 1, 12));
}

/**
 * The instant a clock time on a night stands for, in the browser's own time zone: `23:40` on the night of
 * 2026-12-01 is that evening, `02:10` the morning of the 2nd, and from the app's 07:00 rollover on it is the night's
 * own day (`10:00`, a Sun session). Null for a time that is not HH:MM.
 */
export function eventTime(night: string, clock: string): string | null {
  const m = /^(\d{1,2}):(\d{2})$/.exec(clock.trim());
  if (!m) return null;
  const hour = Number(m[1]);
  const minute = Number(m[2]);
  if (hour > 23 || minute > 59) return null;
  const day = hour < NIGHT_ROLLOVER_HOUR ? nextDay(night) : night;
  const local = new Date(`${day}T${String(hour).padStart(2, '0')}:${m[2]}:00`);
  return Number.isNaN(local.getTime()) ? null : local.toISOString();
}

/** The clock time an entry is shown at, HH:MM local: when it happened, else when it was written. */
export function clockOf(entry: Pick<JournalEntry, 'at' | 'createdAt'>): string {
  const d = new Date(entry.at ?? entry.createdAt);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** The same time as it is read on screen and on paper, in the browser's clock style (11:40 PM or 23:40). `clockOf` stays
 *  HH:MM because a time input needs that. */
export function clockLabel(entry: Pick<JournalEntry, 'at' | 'createdAt'>): string {
  return formatClock(new Date(entry.at ?? entry.createdAt));
}

/** The night a moment belongs to, YYYY-MM-DD in the browser's time zone, with the app's 07:00 rollover. */
export function nightOf(now: Date): string {
  return plannerDateKeyForInstant(now);
}

/** The clock time to suggest for a new entry: now, when the night is the one under way, else nothing to guess from. */
export function suggestedClock(night: string, now = new Date()): string {
  return night === nightOf(now) ? clockOf({ at: now.toISOString(), createdAt: now.toISOString() }) : '';
}

/** A night's entries as one object's page shows them: the ones about the whole night, and the ones about this object.
 *  A comment on one picture (`filePath` set) belongs to that picture, not to the night's logbook. */
export function entriesFor(entries: JournalEntry[], objectIds: readonly string[]): JournalEntry[] {
  return entries.filter(e => !e.filePath && (e.objectId === null || objectIds.includes(e.objectId)));
}

/** In the order things happened. */
export function byTime(entries: JournalEntry[]): JournalEntry[] {
  return [...entries].sort((a, b) => (a.at ?? a.createdAt).localeCompare(b.at ?? b.createdAt) || a.id.localeCompare(b.id));
}

/** The objects imaged each night, by name, once each: what a night's whole-night entries are about. */
export function objectsByNight(observations: Pick<ObservationSummary, 'objectId' | 'objectName' | 'date'>[]): Map<string, { objectId: string; objectName: string }[]> {
  const out = new Map<string, { objectId: string; objectName: string }[]>();
  for (const o of observations) {
    const list = out.get(o.date) ?? [];
    if (!list.some(x => x.objectId === o.objectId)) list.push({ objectId: o.objectId, objectName: o.objectName || o.objectId });
    out.set(o.date, list);
  }
  for (const list of out.values()) list.sort((a, b) => a.objectName.localeCompare(b.objectName, undefined, { numeric: true }));
  return out;
}
