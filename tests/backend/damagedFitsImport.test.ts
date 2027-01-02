import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import os from 'os';
import path from 'path';
import fs from 'fs';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-damagedfits-test-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import { scanImportFolder } from '../../server/lib/library/folderScan';
import { runImport, claimImportLock, getImportStatus } from '../../server/lib/library/import';
import { commitSource, rescanSource, scanSource } from '../../server/lib/library/librarySources';
import { getLibraryFilesForObject, recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { countedTotal, objectNights } from '../../server/lib/library/nightRecord';
import { picturedNights } from '../../server/lib/library/picturedNights';
import { getLocalSessions } from '../../server/lib/library/observations';
import { isObjectIndexed, reconcileLibraryIndex } from '../../server/lib/library/libraryIndex';
import { createProfile } from '../../server/lib/telescopes';
import { libraryRouter } from '../../server/routes/library';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';
import { fitsBytes } from './helpers/fitsBytes';

const sources: string[] = [];
const tmp = (): string => {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-damagedfits-src-')));
  sources.push(dir);
  return dir;
};
const stack = (target: string, time: string) => `Stacked_22_${target}_10.0s_LP_20241009-${time}.fit`;
const settings = { importFits: true, importJpg: true };

/** One good stack, one text file, one empty file and one cut short, for `target`. */
function mixedTree(target: string): string {
  const root = tmp();
  const dir = path.join(root, target);
  fs.mkdirSync(dir);
  fs.writeFileSync(path.join(dir, stack(target, '210000')), fitsBytes());
  fs.writeFileSync(path.join(dir, stack(target, '211000')), 'this is a text file.\n');
  fs.writeFileSync(path.join(dir, stack(target, '212000')), '');
  fs.writeFileSync(path.join(dir, stack(target, '213000')), fitsBytes(100, 100).subarray(0, 2900));
  return root;
}

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  vi.stubGlobal('fetch', ((original) => (input: string | URL | Request, init?: RequestInit) =>
    String(input).startsWith('http://127.0.0.1') ? original(input, init) : Promise.reject(new Error('offline in tests')))(fetch));
  const app = express();
  app.use(apiEnvelope);
  app.use('/library', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  vi.unstubAllGlobals();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  for (const dir of sources) fs.rmSync(dir, { recursive: true, force: true });
});

/** A JPEG as far as its markers go: a header segment holding its own small picture, then the image data. */
const jpeg = (whole = true): Buffer => Buffer.concat([
  Buffer.from([0xff, 0xd8, 0xff, 0xe1, 0x00, 0x06, 0xff, 0xd8, 0xff, 0xd9]),
  Buffer.from([0xff, 0xda, 0x00, 0x02]),
  Buffer.alloc(600, 0x11),
  ...(whole ? [Buffer.from([0xff, 0xd9])] : []),
]);

describe('a damaged picture at import', () => {
  it('is left out when empty or cut short, and named', async () => {
    const root = tmp();
    const dir = path.join(root, 'M13');
    fs.mkdirSync(dir);
    const shot = (time: string) => stack('M13', time).replace('.fit', '.jpg');
    fs.writeFileSync(path.join(dir, shot('210000')), jpeg());
    fs.writeFileSync(path.join(dir, shot('211000')), '');
    fs.writeFileSync(path.join(dir, shot('212000')), jpeg(false));

    const result = await scanImportFolder(root, settings);

    expect(result.totals.files).toBe(1);
    const skip = result.skipped.find(s => s.reason === 'damaged-image');
    expect(skip?.count).toBe(2);
    expect(skip?.samples).toContain(shot('212000'));
  });
});

describe('a damaged FITS file at import', () => {
  it('is left out of a folder scan, and named', async () => {
    const result = await scanImportFolder(mixedTree('M17'), settings);

    expect(result.totals.files).toBe(1);
    const skip = result.skipped.find(s => s.reason === 'damaged-fits');
    expect(skip?.count).toBe(3);
    expect(skip?.samples).toContain(stack('M17', '211000'));
  });

  it('is not saved by a telescope sync, and a later sync picks it up once it is whole', async () => {
    const device = mixedTree('M27');
    const profile = createProfile({ name: 'Damaged', kind: 'other', connectionType: 'local', localPath: device });

    expect(claimImportLock()).toBe(true);
    await runImport(undefined, undefined, { telescopeId: profile.id });

    expect(getLibraryFilesForObject('M27').map(r => r.fileName)).toEqual([stack('M27', '210000')]);
    expect(getImportStatus().skipped.find(s => s.reason === 'damaged-fits')?.count).toBe(3);
    expect(getImportStatus().error).toBeNull();
    // The source is never touched.
    expect(fs.readdirSync(path.join(device, 'M27'))).toHaveLength(4);

    fs.writeFileSync(path.join(device, 'M27', stack('M27', '213000')), fitsBytes(100, 100));
    expect(claimImportLock()).toBe(true);
    await runImport(undefined, undefined, { telescopeId: profile.id });

    expect(getLibraryFilesForObject('M27').map(r => r.fileName).sort())
      .toEqual([stack('M27', '210000'), stack('M27', '213000')]);
  });

  it('makes no object when a sync finds nothing but damaged files', async () => {
    const device = tmp();
    fs.mkdirSync(path.join(device, 'M57'));
    fs.writeFileSync(path.join(device, 'M57', stack('M57', '210000')), '');
    const profile = createProfile({ name: 'All damaged', kind: 'other', connectionType: 'local', localPath: device });

    expect(claimImportLock()).toBe(true);
    await runImport(undefined, undefined, { telescopeId: profile.id });

    expect(db.prepare('SELECT 1 FROM libraryObjects WHERE objectId = ?').get('M57')).toBeUndefined();
    expect(fs.existsSync(path.join(LIBRARY_DIR, 'M57'))).toBe(false);
  });

  it('is not linked, and a rescan keeps a linked file that stops reading', async () => {
    const root = mixedTree('M51');
    expect((await scanSource(root, settings)).skipped.find(s => s.reason === 'damaged-fits')?.count).toBe(3);

    const { sourceId, filesLinked } = await commitSource(root, settings, { label: 'Damaged' });
    expect(filesLinked).toBe(1);

    // Being rewritten while the rescan runs: still linked, never marked missing.
    fs.writeFileSync(path.join(root, 'M51', stack('M51', '210000')), '');
    fs.writeFileSync(path.join(root, 'M51', stack('M51', '213000')), fitsBytes(100, 100));
    const rescan = await rescanSource(sourceId, settings);

    expect(rescan).toMatchObject({ added: 1, missing: 0, removed: 0 });
    expect(getLibraryFilesForObject('M51')).toHaveLength(2);
  });
});

describe('an empty FITS file already in the library', () => {
  const night = '2024-10-09';

  async function seed(objectId: string, mtimeMs: number | null): Promise<void> {
    const fileName = stack(objectId, '212654');
    fs.mkdirSync(path.join(LIBRARY_DIR, objectId), { recursive: true });
    fs.writeFileSync(path.join(LIBRARY_DIR, objectId, fileName), '');
    db.prepare(
      `INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport, deleted) VALUES (?, ?, 1, ?, 0)`,
    ).run(objectId, objectId, new Date().toISOString());
    db.prepare('INSERT INTO librarySessions (objectId, date) VALUES (?, ?)').run(objectId, night);
    recordLibraryFile({
      objectId, folderName: objectId, fileName, captureDate: night, captureTime: '212654', bytes: 0, mtimeMs,
    });
  }

  it('counts no frames, no time and no picture', async () => {
    await seed('M8', 1);
    // As on a real library: the index has walked the object. A pass the imports above started may still be running, and
    // a call made meanwhile joins it, so wait until this object is done.
    await vi.waitFor(async () => {
      await reconcileLibraryIndex({ objectIds: ['M8'] });
      expect(isObjectIndexed('M8')).toBe(true);
    });

    const nights = await objectNights('M8');
    expect(countedTotal(nights)).toEqual({ nights: 0, frames: 0, exposureSec: 0 });
    expect(nights.map(n => [n.night, n.state])).toEqual([[night, 'noPicture']]);
    expect([...picturedNights('M8')]).toEqual([]);
    expect(getLocalSessions('M8')[0]).toMatchObject({ fileCount: 1, stackedCount: 0 });
  });

  it('counts as before while the size is not known yet', async () => {
    await seed('M20', null);

    expect(countedTotal(await objectNights('M20'))).toEqual({ nights: 1, frames: 22, exposureSec: 220 });
  });
});

describe('GET /library/fits-thumbnail on a damaged file', () => {
  it('answers 422 with a code, and 404 when the file is gone', async () => {
    fs.mkdirSync(path.join(LIBRARY_DIR, 'M16'), { recursive: true });
    const write = (name: string, bytes: Buffer | string) => fs.writeFileSync(path.join(LIBRARY_DIR, 'M16', name), bytes);
    write('empty.fit', '');
    write('text.fit', 'this is a text file.\n');
    write('short.fit', fitsBytes(100, 100).subarray(0, 2900));
    const get = (name: string) => fetch(`${baseUrl}/library/fits-thumbnail?path=${encodeURIComponent(`M16/${name}`)}`);

    for (const name of ['empty.fit', 'text.fit', 'short.fit']) {
      const res = await get(name);
      expect([name, res.status]).toEqual([name, 422]);
      expect(await res.json()).toMatchObject({ error: { code: 'FITS_DAMAGED' } });
    }
    expect((await get('gone.fit')).status).toBe(404);
  });
});
