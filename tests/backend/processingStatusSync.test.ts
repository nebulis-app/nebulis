import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// An object's status follows what it holds: a processed image or a processing project makes it "processed", none
// makes it "unprocessed". Existing libraries are set once at start. The one-off runs when the library module loads,
// so the rows are written straight into SQLite before importing it again.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-processing-status-sync-'));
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
  const processed = await import('../../server/lib/library/processed');
  const { LIBRARY_DIR } = await import('../../server/lib/paths');
  return { db, objects, processed, LIBRARY_DIR };
}

const statuses = (db: { prepare: (sql: string) => { all: () => unknown[] } }) => Object.fromEntries(
  (db.prepare('SELECT objectId, processingStatus FROM libraryObjects').all() as { objectId: string; processingStatus: string }[])
    .map(r => [r.objectId, r.processingStatus]),
);

function stagedImage(name: string): string {
  const p = path.join(os.tmpdir(), `processing-status-${Date.now()}-${Math.random().toString(36).slice(2)}-${name}`);
  fs.writeFileSync(p, 'jpeg bytes');
  return p;
}

describe('processing status from what an object holds', () => {
  it('lifts unprocessed objects that hold content once at start, keeps hand-set statuses, and runs only once', async () => {
    {
      const { db, objects } = await freshModules();
      const seed = [
        ['M20', 'processing'], // a project and an image, marked Processing by hand: kept
        ['M42', 'unprocessed'], // an image only
        ['M1', 'processed'], // nothing at all, marked Processed by hand: kept
        ['M8', 'processing'], // nothing: work may be under way outside Nebulis
        ['M45', 'unprocessed'], // only a Dwarf re-stack
        ['M31', 'unprocessed'], // an open project
      ] as const;
      for (const [id, s] of seed) {
        objects.stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
        db.prepare('UPDATE libraryObjects SET processingStatus = ? WHERE objectId = ?').run(s, id);
      }
      const image = db.prepare(
        `INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
         VALUES (?, ?, NULL, ?, ?, '', '', 1, 'image/jpeg', ?, NULL, ?)`,
      );
      image.run('i1', 'M20', 'a.jpg', 'a.jpg', new Date().toISOString(), 'user');
      image.run('i2', 'M42', 'b.jpg', 'b.jpg', new Date().toISOString(), 'user');
      image.run('i3', 'M45', 'c.jpg', 'c.jpg', new Date().toISOString(), 'dwarf-restack');
      db.prepare(
        `INSERT INTO projectArchives (id, objectId, filename, originalName, title, notes, software, size, mimeType, uploadedAt)
         VALUES ('p1', 'M20', 'p.zip', 'p.zip', '', '', '', 1, 'application/zip', ?)`,
      ).run(new Date().toISOString());
      const now = new Date().toISOString();
      db.prepare("INSERT INTO projects (id, objectId, name, includeNewNights, createdAt, updatedAt) VALUES ('pr1', 'M31', 'M31', 1, ?, ?)").run(now, now);
      db.prepare('UPDATE appSettings SET processingStatusContentSyncDone = 0, processingStatusProjectSyncDone = 0 WHERE id = 1').run();
      db.close();
    }
    {
      const { db } = await freshModules();
      expect(statuses(db)).toEqual({ M20: 'processing', M42: 'processed', M1: 'processed', M8: 'processing', M45: 'unprocessed', M31: 'processing' });
      db.prepare("UPDATE libraryObjects SET processingStatus = 'unprocessed' WHERE objectId = 'M42'").run();
      db.close();
    }
    {
      const { db } = await freshModules();
      expect(statuses(db).M42).toBe('unprocessed');
      db.close();
    }
    // Three cold starts of the library module: slow under a full parallel run.
  }, 30_000);

  it('follows a processed image added, then the last one deleted', async () => {
    const { db, objects, processed, LIBRARY_DIR } = await freshModules();
    objects.stmts.upsertObject.run('NGC7000', 'NGC7000', 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
    fs.mkdirSync(path.join(LIBRARY_DIR, 'NGC7000'), { recursive: true });
    expect(statuses(db).NGC7000).toBe('unprocessed');

    const first = processed.addProcessedImage('NGC7000', null, stagedImage('a.jpg'), 'a.jpg', 'image/jpeg', '', '');
    expect(statuses(db).NGC7000).toBe('processed');
    const second = processed.addProcessedImage('NGC7000', null, stagedImage('b.jpg'), 'b.jpg', 'image/jpeg', '', '');
    processed.deleteProcessedImage(first.id);
    expect(statuses(db).NGC7000).toBe('processed');
    processed.deleteProcessedImage(second.id);
    expect(statuses(db).NGC7000).toBe('unprocessed');

    // A Dwarf's own re-stack is not a processed image anyone made.
    processed.addProcessedImage('NGC7000', null, stagedImage('c.jpg'), 'c.jpg', 'image/jpeg', '', '', null, 'dwarf-restack');
    expect(statuses(db).NGC7000).toBe('unprocessed');
    db.close();
  });
});
