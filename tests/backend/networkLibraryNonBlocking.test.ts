import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

// A dot-free temp DATA_DIR, set before any server module loads (paths.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-nonblocking-'));
  process.env.DATA_DIR = dir;
  return dir;
});

// The library behaves as a network share: every synchronous call on it would freeze the server.
vi.mock('../../server/lib/libraryPath', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/libraryPath')>();
  const fsMod = (await import('fs')).default;
  return {
    ...actual,
    isNetworkLocation: () => true,
    statLibraryFileForServe: (abs: string) => fsMod.promises.stat(abs),
    // What the real helper does for a network library. Its own call to statLibraryFileForServe is
    // inside the module, where the mocks above do not reach.
    statLibraryFileIfPresent: (abs: string) => fsMod.promises.stat(abs).catch(() => null),
  };
});

const observations = vi.hoisted(() => ({ list: [] as { thumbnailUrl: string }[] }));
vi.mock('../../server/lib/library/observations', async importOriginal => ({
  ...(await importOriginal<typeof import('../../server/lib/library/observations')>()),
  getLocalObservations: () => observations.list,
}));

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { resolveObjectImagePath } from '../../server/lib/library/gallery';
import { getIntegrationBreakdownAsync, getLocalIntegrationStats, warmSubFrameHeaders } from '../../server/lib/library/integration';
import { prewarmSessionThumbnails } from '../../server/lib/library/sessionThumbnailPrewarm';

const OBJECT_ID = 'NGC6888';
const GALLERY_REL = `${OBJECT_ID}/gallery_${OBJECT_ID}.jpg`;
const fileUrl = (rel: string) => `/api/v1/library/file/thumbnail?path=${encodeURIComponent(rel)}`;

/** Run `work` and return every synchronous exists/stat/open call it made under the library. */
async function syncLibraryCalls(work: () => Promise<unknown>): Promise<string[]> {
  const exists = vi.spyOn(fs, 'existsSync');
  const stat = vi.spyOn(fs, 'statSync');
  const open = vi.spyOn(fs, 'openSync');
  try {
    await work();
    return [...exists.mock.calls, ...stat.mock.calls, ...open.mock.calls]
      .map(call => String(call[0]))
      .filter(p => p.startsWith(LIBRARY_DIR + path.sep));
  } finally {
    exists.mockRestore();
    stat.mockRestore();
    open.mockRestore();
  }
}

beforeAll(async () => {
  fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true });
  await sharp({ create: { width: 8, height: 8, channels: 3, background: '#445566' } })
    .jpeg()
    .toFile(path.join(LIBRARY_DIR, GALLERY_REL));
  db.prepare('INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 1, ?)')
    .run(OBJECT_ID, OBJECT_ID, new Date().toISOString());
  db.prepare('UPDATE libraryObjects SET galleryImage = ?, galleryImageUserSet = 1 WHERE objectId = ?')
    .run(GALLERY_REL, OBJECT_ID);
});

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('a network library never blocks the server', () => {
  it('looks up an object picture without synchronous calls on the library', async () => {
    let result: string | null = null;
    const calls = await syncLibraryCalls(async () => { result = await resolveObjectImagePath(OBJECT_ID); });
    expect(result).toBe(path.join(LIBRARY_DIR, GALLERY_REL));
    expect(calls).toEqual([]);
  });

  it('pre-warms session thumbnails without synchronous calls on the library', async () => {
    observations.list = [
      { thumbnailUrl: fileUrl(GALLERY_REL) },
      { thumbnailUrl: fileUrl(`${OBJECT_ID}/gone.jpg`) },
      { thumbnailUrl: `/api/v1/library/objects/${OBJECT_ID}/thumbnail` },
    ];
    let result: Awaited<ReturnType<typeof prewarmSessionThumbnails>> | undefined;
    const calls = await syncLibraryCalls(async () => { result = await prewarmSessionThumbnails('test'); });
    expect(result).toEqual({ warmed: 2, cached: 0, skipped: 1, errors: 0 });
    expect(calls).toEqual([]);
  });

  it('reads sub-frame headers it has not cached without opening a file synchronously', async () => {
    const header = ['SIMPLE  =                    T', 'EXPTIME =                   10', 'END'].map(c => c.padEnd(80)).join('').padEnd(2880);
    const works: [string, () => Promise<unknown>][] = [
      ['nightly totals', () => getLocalIntegrationStats(OBJECT_ID)],
      ['per filter', () => getIntegrationBreakdownAsync(OBJECT_ID)],
      ['warm-up', () => warmSubFrameHeaders([OBJECT_ID])],
    ];
    for (const n of [1, 2, 3]) {
      fs.writeFileSync(path.join(LIBRARY_DIR, OBJECT_ID, `Light_${OBJECT_ID}_10.0s_IRCUT_20260920-23000${n}.fit`), header);
    }
    for (const [name, work] of works) {
      db.prepare('DELETE FROM subFrameHeaderCache').run();
      const calls = (await syncLibraryCalls(work)).filter(p => p.endsWith('.fit'));
      expect(calls, name).toEqual([]);
      expect(db.prepare('SELECT COUNT(*) AS n FROM subFrameHeaderCache').get(), name).toEqual({ n: 3 });
    }
  });
});
