import type Database from 'better-sqlite3';

/** Adds what a book gained after the table first shipped: the album it was made from, the picture picked per object, and how many pictures a chapter prints. */
export function addBookColumns(handle: Database.Database): void {
  const cols = handle.prepare<[], { name: string }>('PRAGMA table_info(books)').all();
  if (!cols.some(c => c.name === 'albumId')) handle.prepare('ALTER TABLE books ADD COLUMN albumId TEXT').run();
  if (!cols.some(c => c.name === 'objectImageIds')) handle.prepare("ALTER TABLE books ADD COLUMN objectImageIds TEXT NOT NULL DEFAULT '{}'").run();
  if (!cols.some(c => c.name === 'picturesPerObject')) handle.prepare('ALTER TABLE books ADD COLUMN picturesPerObject INTEGER NOT NULL DEFAULT 1').run();
  if (!cols.some(c => c.name === 'objectPictureIds')) handle.prepare("ALTER TABLE books ADD COLUMN objectPictureIds TEXT NOT NULL DEFAULT '{}'").run();
}
