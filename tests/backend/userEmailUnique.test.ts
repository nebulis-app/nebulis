import { describe, it, expect, beforeEach } from 'vitest';
import Database from 'better-sqlite3';
import db from '../../server/lib/db';
import { registerUser, updateUserProfile } from '../../server/lib/auth';
import { ensureUniqueEmailIndex } from '../../server/lib/userEmailIndex';

describe('one email per account', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM users').run();
  });

  it('registerUser refuses an email another account has, ignoring case and spaces', async () => {
    await registerUser('alice', 'password1', 'Alice', 'alice@example.com');
    await expect(registerUser('bob', 'password1', 'Bob', '  Alice@Example.com ')).rejects.toThrow('Email already in use');
  });

  it('updateUserProfile refuses a duplicate, allows keeping its own email, and allows clearing it', async () => {
    const a = await registerUser('alice', 'password1', 'Alice', 'alice@example.com');
    const b = await registerUser('bob', 'password1', 'Bob', 'bob@example.com');
    expect(() => updateUserProfile(b.user.id, 'Bob', ' ALICE@example.com ')).toThrow('Email already in use');
    expect(updateUserProfile(a.user.id, 'Alice 2', 'alice@example.com')).toBe(true);
    expect(updateUserProfile(b.user.id, 'Bob', '')).toBe(true);
    expect(updateUserProfile(a.user.id, 'Alice', 'ALICE@example.com')).toBe(true);
    const row = db.prepare('SELECT email FROM users WHERE id = ?').get(a.user.id) as { email: string };
    expect(row.email).toBe('alice@example.com');
  });

  it('the database itself refuses a duplicate, but any number of accounts may have no email', async () => {
    await registerUser('alice', 'password1', 'Alice', 'alice@example.com');
    const insert = db.prepare("INSERT INTO users (id, username, email, passwordHash, displayName, createdAt, role) VALUES (?, ?, ?, 'x', ?, ?, 'viewer')");
    expect(() => insert.run('u2', 'dupe', 'ALICE@example.com', 'Dupe', 'now')).toThrow(/UNIQUE/);
    insert.run('u3', 'none1', '', 'None1', 'now');
    insert.run('u4', 'none2', '', 'None2', 'now');
  });
});

describe('ensureUniqueEmailIndex', () => {
  function usersDb(rows: Array<[string, string]>): Database.Database {
    const d = new Database(':memory:');
    d.exec("CREATE TABLE users (id TEXT PRIMARY KEY, email TEXT NOT NULL DEFAULT '' COLLATE NOCASE)");
    rows.forEach(([id, email], i) => d.prepare('INSERT INTO users (id, email) VALUES (?, ?)').run(`${id}${i}`, email));
    return d;
  }

  it('creates the index when emails are already unique', () => {
    const d = usersDb([['a', 'a@x.com'], ['b', ''], ['c', '']]);
    expect(ensureUniqueEmailIndex(d)).toEqual({ created: true, duplicates: 0 });
    expect(() => d.prepare("INSERT INTO users (id, email) VALUES ('z', 'A@X.com')").run()).toThrow(/UNIQUE/);
  });

  it('does not throw when old data already has duplicates; it reports them and leaves the index out', () => {
    const d = usersDb([['a', 'dup@x.com'], ['b', 'DUP@x.com'], ['c', 'ok@x.com']]);
    expect(ensureUniqueEmailIndex(d)).toEqual({ created: false, duplicates: 1 });
    // Startup carries on; the application code still refuses new duplicates.
    d.prepare("INSERT INTO users (id, email) VALUES ('z', 'dup@x.com')").run();
  });
});
