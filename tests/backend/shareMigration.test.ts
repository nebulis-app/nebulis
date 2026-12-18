import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { ensureShareSchema } from '../../server/lib/share/store';

describe('share schema migration', () => {
  it('adds the share tables and appSettings columns to an old database, and is idempotent', () => {
    const old = new Database(':memory:');
    old.exec('CREATE TABLE appSettings (id INTEGER PRIMARY KEY, latitude REAL)');

    ensureShareSchema(old);
    ensureShareSchema(old);

    const tables = (old.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[])
      .map(t => t.name);
    expect(tables).toEqual(expect.arrayContaining(['albums', 'albumImages', 'shareLinks']));

    const columns = (old.prepare('PRAGMA table_info(appSettings)').all() as { name: string }[])
      .map(c => c.name);
    expect(columns).toEqual(expect.arrayContaining([
      'shareEnabled',
      'sharePublicUrl',
      'sharePublicOnly',
    ]));

    old.close();
  });

  it('drops the hosted version\'s required link columns, keeping the links', () => {
    const hosted = new Database(':memory:');
    hosted.exec(`CREATE TABLE shareLinks (id TEXT PRIMARY KEY, token TEXT NOT NULL, albumId TEXT NOT NULL, url TEXT NOT NULL,
      deleteToken TEXT NOT NULL, createdBy TEXT, createdAt INTEGER NOT NULL, publishedAt INTEGER, expiresAt INTEGER NOT NULL,
      deletedAt INTEGER, views INTEGER NOT NULL DEFAULT 0, countViews INTEGER NOT NULL DEFAULT 0, fullSize INTEGER NOT NULL DEFAULT 0,
      lang TEXT NOT NULL DEFAULT 'en');
      INSERT INTO shareLinks (id, token, albumId, url, deleteToken, createdAt, expiresAt) VALUES ('l', 't', 'a', 'u', 'd', 1, 2);`);

    ensureShareSchema(hosted);

    expect(hosted.prepare('SELECT * FROM shareLinks').all()).toMatchObject([{ id: 'l', token: 't' }]);
    const columns = (hosted.prepare('PRAGMA table_info(shareLinks)').all() as { name: string }[]).map(c => c.name);
    expect(columns).not.toContain('url');
    expect(columns).not.toContain('deleteToken');
    hosted.close();
  });
});
