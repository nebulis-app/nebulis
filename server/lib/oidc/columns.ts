/**
 * Column added to oidcConfig after the table first shipped. Kept out of db.ts so it can be tested on its own.
 */
import type Database from 'better-sqlite3';

/**
 * `matchByEmail` is added switched OFF. Settings an admin saved before it existed must not silently gain a new way to sign in
 * as an existing account; they turn it on on purpose. (A brand-new setup starts with it on in the form, where the admin
 * sees the switch and its warning, and the saved value always comes from the form.)
 */
export function ensureMatchByEmailColumn(db: Database.Database): void {
  const cols = db.prepare<[], { name: string }>('PRAGMA table_info(oidcConfig)').all();
  if (!cols.some((c) => c.name === 'matchByEmail')) {
    db.prepare('ALTER TABLE oidcConfig ADD COLUMN matchByEmail INTEGER NOT NULL DEFAULT 0').run();
  }
}
