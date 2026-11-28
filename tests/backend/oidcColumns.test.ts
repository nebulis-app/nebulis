import { describe, it, expect } from 'vitest';
import Database from 'better-sqlite3';
import { ensureMatchByEmailColumn } from '../../server/lib/oidc/columns';

describe('ensureMatchByEmailColumn', () => {
  function oldDb(): Database.Database {
    const d = new Database(':memory:');
    d.exec(`CREATE TABLE oidcConfig (id INTEGER PRIMARY KEY CHECK (id = 1), enabled INTEGER NOT NULL DEFAULT 0, autoCreate INTEGER NOT NULL DEFAULT 0)`);
    d.prepare('INSERT INTO oidcConfig (id, enabled) VALUES (1, 1)').run();
    return d;
  }

  it('adds the column switched OFF for settings saved before it existed, so nobody gains email matching unasked', () => {
    const d = oldDb();
    ensureMatchByEmailColumn(d);
    const row = d.prepare('SELECT matchByEmail FROM oidcConfig WHERE id = 1').get() as { matchByEmail: number };
    expect(row.matchByEmail).toBe(0);
  });

  it('leaves a value an admin already chose alone on later starts', () => {
    const d = oldDb();
    ensureMatchByEmailColumn(d);
    d.prepare('UPDATE oidcConfig SET matchByEmail = 1 WHERE id = 1').run();
    ensureMatchByEmailColumn(d);
    expect((d.prepare('SELECT matchByEmail FROM oidcConfig WHERE id = 1').get() as { matchByEmail: number }).matchByEmail).toBe(1);
  });
});
