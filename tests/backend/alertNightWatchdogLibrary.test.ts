import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

/** The watchdog against a real library: a frame that cannot be read must not use up every pass. */
const TEST_DIRS = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const root = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-watchdog-library-'));
  const data = _path.join(root, 'data');
  const library = _path.join(root, 'library');
  _fs.mkdirSync(data, { recursive: true });
  _fs.mkdirSync(_path.join(library, 'M42'), { recursive: true });
  process.env.DATA_DIR = data;
  process.env.LIBRARY_DIR = library;
  return { root, library };
});

import db from '../../server/lib/db';
import { measureMissing } from '../../server/lib/alerts/nightWatchdog';
import { failureFor } from '../../server/lib/frameAnalysis/failures';
import { bumpFrameAnalysisCache } from '../../server/lib/frameAnalysis/service';

const NIGHT = '2026-11-20';
const BROKEN = ['210000', '210010'].map(t => `M42/Light_M 42_10.0s_IRCUT_20261120-${t}.fit`);

beforeAll(() => {
  db.prepare("INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES ('M42', 'M42', 0, ?)").run(new Date().toISOString());
  for (const rel of BROKEN) {
    fs.writeFileSync(path.join(TEST_DIRS.library, rel), 'not a FITS file');
    const st = fs.statSync(path.join(TEST_DIRS.library, rel));
    db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, bytes, importedAt, mtimeMs)
      VALUES ('M42', ?, ?, ?, 'sub', ?, ?, ?, ?)`).run(rel, path.basename(rel), path.basename(rel), NIGHT, st.size, new Date().toISOString(), Math.round(st.mtimeMs));
  }
});

afterAll(() => fs.rmSync(TEST_DIRS.root, { recursive: true, force: true }));

describe('measuring what tonight still lacks', () => {
  it('remembers a frame it cannot read, and leaves it alone while it is backing off', async () => {
    bumpFrameAnalysisCache();
    await measureMissing(['M42'], NIGHT);
    expect(BROKEN.map(p => failureFor(p)?.attempts)).toEqual([1, 1]);
    // The next pass, five minutes later in real use, is inside the backoff: the budget stays free for new frames.
    await measureMissing(['M42'], NIGHT);
    expect(BROKEN.map(p => failureFor(p)?.attempts)).toEqual([1, 1]);
  });
});
