import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';

// A database from before the backfill existed: an object with a processing project, still "unprocessed". The
// backfill runs when the library module loads, so the rows are written straight into SQLite before importing it.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-project-status-backfill-'));
  process.env.DATA_DIR = dir;
  return dir;
});

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

async function freshModules() {
  vi.resetModules();
  const db = (await import('../../server/lib/db')).default;
  const objects = await import('../../server/lib/library/objects');
  return { db, objects };
}

describe('one-off status for objects that already have a processing project', () => {
  it('marks them Processing once, and never again', async () => {
    // First start: create the schema, then shape the data as an older version left it.
    {
      const { db, objects } = await freshModules();
      for (const [id, s] of [['M31', 'unprocessed'], ['M33', 'unprocessed'], ['M42', 'processed']] as const) {
        objects.stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
        db.prepare('UPDATE libraryObjects SET processingStatus = ? WHERE objectId = ?').run(s, id);
      }
      const insert = db.prepare(
        `INSERT INTO projectArchives (id, objectId, filename, originalName, title, notes, software, size, mimeType, uploadedAt)
         VALUES (?, ?, 'p.zip', 'p.zip', '', '', '', 1, 'application/zip', ?)`,
      );
      insert.run('p1', 'M31', new Date().toISOString());
      insert.run('p2', 'M42', new Date().toISOString());
      db.prepare('UPDATE appSettings SET projectStatusBackfillDone = 0 WHERE id = 1').run();
      db.close();
    }

    // The upgrade start runs the backfill.
    {
      const { db } = await freshModules();
      const rows = Object.fromEntries(
        db.prepare<[], { objectId: string; processingStatus: string }>('SELECT objectId, processingStatus FROM libraryObjects').all()
          .map(r => [r.objectId, r.processingStatus]),
      );
      expect(rows).toEqual({ M31: 'processing', M33: 'unprocessed', M42: 'processed' });
      // The user sets M31 back; a later start must not change it again.
      db.prepare("UPDATE libraryObjects SET processingStatus = 'unprocessed' WHERE objectId = 'M31'").run();
      db.close();
    }
    {
      const { db } = await freshModules();
      expect(db.prepare<[], { s: string }>("SELECT processingStatus AS s FROM libraryObjects WHERE objectId = 'M31'").get()?.s).toBe('unprocessed');
      db.close();
    }
  // Three fresh loads of the database module, each creating the schema and running every migration: about 2 s
  // each, so the 5 s default timed out on CI runners.
  }, 30_000);
});
