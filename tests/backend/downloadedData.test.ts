import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

let dataDir = '';
let lib: typeof import('../../server/lib/downloadedData.js');

function put(rel: string, bytes: number) {
  const file = path.join(dataDir, rel);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.alloc(bytes, 1));
}

beforeAll(async () => {
  dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neb-downloaded-'));
  process.env.DATA_DIR = dataDir;
  process.env.LOGS_DIR = path.join(dataDir, 'logs');
  lib = await import('../../server/lib/downloadedData.js');
});
afterAll(() => { fs.rmSync(dataDir, { recursive: true, force: true }); });

describe('downloaded data', () => {
  it('sizes each source apart, and leaves out data that is not a cache', async () => {
    put('stellarium-cdn/host/a.bin', 100);
    put('sky-cache/hips-tiles/t.jpg', 10);
    put('sky-cache/cutouts/c.jpg', 20);
    put('sky-cache/resized/r.jpg', 40);
    put('sky-cache/M31_master.jpg', 400);
    put('tle-catalog.json', 7);
    put('astap/db.bin', 9);
    const bySource = Object.fromEntries((await lib.getDownloadedDataUsage()).map(s => [s.id, s]));
    expect(bySource.skyTiles.bytes).toBe(100);
    expect(bySource.surveyTiles.bytes).toBe(30);
    expect(bySource.resizedPictures.bytes).toBe(40);
    expect(bySource.skyTiles.limitBytes).toBeGreaterThan(0);
    expect(bySource.resizedPictures.limitBytes).toBeNull();
    expect(bySource.skyTiles.newestMs).toBeGreaterThan(0);
    // Pack pictures, satellite data and plate-solver data are not listed, so nothing offers to clear them.
    expect(Object.keys(bySource).sort()).toEqual(['resizedPictures', 'skyTiles', 'surveyTiles', 'thumbnails']);
  });

  it('clears one source and leaves its neighbors, including pack pictures in the same folder', async () => {
    const freed = await lib.clearDownloadedData('resizedPictures');
    expect(freed).toEqual({ freedBytes: 40, files: 1 });
    expect(fs.existsSync(path.join(dataDir, 'sky-cache/resized'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'sky-cache/resized/r.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'sky-cache/M31_master.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'sky-cache/hips-tiles/t.jpg'))).toBe(true);
  });

  it('clears every folder of a source that has more than one', async () => {
    const freed = await lib.clearDownloadedData('surveyTiles');
    expect(freed).toEqual({ freedBytes: 30, files: 2 });
    expect(fs.existsSync(path.join(dataDir, 'sky-cache/hips-tiles/t.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'sky-cache/cutouts/c.jpg'))).toBe(false);
    expect(fs.existsSync(path.join(dataDir, 'stellarium-cdn/host/a.bin'))).toBe(true);
  });

  it('only knows its own sources, so a request cannot name pack pictures or the library', () => {
    for (const id of ['catalogPictures', 'satellite', 'solverData', 'library', '../library']) {
      expect(lib.isDownloadedSourceId(id)).toBe(false);
    }
    expect(fs.existsSync(path.join(dataDir, 'sky-cache/M31_master.jpg'))).toBe(true);
    expect(fs.existsSync(path.join(dataDir, 'astap/db.bin'))).toBe(true);
  });

  it('does not follow a link out of the folder when clearing', async () => {
    const outside = path.join(dataDir, 'outside');
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, 'keep.txt'), 'keep');
    fs.symlinkSync(outside, path.join(dataDir, 'stellarium-cdn', 'link'));
    await lib.clearDownloadedData('skyTiles');
    expect(fs.readFileSync(path.join(outside, 'keep.txt'), 'utf8')).toBe('keep');
  });
});
