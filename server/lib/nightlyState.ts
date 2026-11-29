/**
 * The local date (YYYY-MM-DD) the nightly batch last finished. Saved in the database, because
 * a date held in memory made every restart after the run time repeat the whole batch.
 */
import db from './db.js';

export function getNightlyLastRanDate(): string | null {
  return db.prepare<[], { nightlyBatchRanDate: string | null }>(
    'SELECT nightlyBatchRanDate FROM libraryMeta WHERE id = 1',
  ).get()?.nightlyBatchRanDate ?? null;
}

export function setNightlyLastRanDate(date: string): void {
  db.prepare('UPDATE libraryMeta SET nightlyBatchRanDate = ? WHERE id = 1').run(date);
}
