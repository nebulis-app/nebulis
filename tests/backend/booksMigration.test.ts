// A books table written before books remembered their album: the columns are added and its rows keep reading.
import { describe, expect, it } from 'vitest';
import Database from 'better-sqlite3';
import { addBookColumns } from '../../server/lib/booksMigration';

describe('addBookColumns', () => {
  const oldTable = () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE books (id TEXT PRIMARY KEY, title TEXT NOT NULL, objectIds TEXT NOT NULL DEFAULT '[]')`);
    db.prepare(`INSERT INTO books (id, title, objectIds) VALUES ('b1', 'Messier', '["M31"]')`).run();
    return db;
  };

  it('gives an existing book no album and no picked pictures', () => {
    const db = oldTable();
    addBookColumns(db);
    expect(db.prepare('SELECT * FROM books').get()).toEqual({ id: 'b1', title: 'Messier', objectIds: '["M31"]', albumId: null, objectImageIds: '{}', picturesPerObject: 1, pictureLayout: 'stacked', chapterLayout: 'detailed', objectPictureIds: '{}', design: null });
  });

  it('can run again', () => {
    const db = oldTable();
    addBookColumns(db);
    addBookColumns(db);
    expect(db.prepare('SELECT COUNT(*) AS n FROM books').get()).toEqual({ n: 1 });
  });
});
