import { describe, it, expect, beforeEach } from 'vitest';
import db from '../../server/lib/db';

describe('OIDC tables', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM oidcConfig').run();
    db.prepare('DELETE FROM userIdentities').run();
  });

  it('creates oidcConfig with one allowed row', () => {
    db.prepare('INSERT INTO oidcConfig (id) VALUES (1)').run();
    expect(() => db.prepare('INSERT INTO oidcConfig (id) VALUES (2)').run()).toThrow();
  });

  it('userIdentities rejects duplicate issuer+subject', () => {
    const insert = db.prepare(
      'INSERT INTO userIdentities (id, userId, issuer, subject, email, createdAt) VALUES (?, ?, ?, ?, ?, ?)',
    );
    insert.run('a', 'u1', 'https://idp.example.com', 'sub-1', '', 1);
    expect(() => insert.run('b', 'u2', 'https://idp.example.com', 'sub-1', '', 2)).toThrow(/UNIQUE/);
  });
});
