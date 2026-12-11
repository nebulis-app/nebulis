import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR to a temp dir before any server module loads (paths.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-calibration-share-'));
  process.env.DATA_DIR = dir;
  return dir;
});

vi.mock('../../server/middleware/rateLimit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/middleware/rateLimit')>();
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { ...actual, apiRateLimiter: pass, burstyRateLimiter: pass, strictRateLimiter: pass };
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { getArchiveDir } from '../../server/lib/library/archiveFolders';
import { listCalibrationCandidates } from '../../server/lib/library/stackingExport';
import { readZipDirectory } from '../../server/lib/library/zipReader';

/**
 * A set of flats shot through several filters at one exposure is one bundle in the Calibration Library, and the
 * stacking plan splits it by filter (and camera angle). A download of the plan's share must hold that share's files
 * only, not every filter's (nebulis-app/nebulis#138: the HO lights got the VIS and Astro flats too).
 */

let server: http.Server;
let baseUrl: string;

const FLATS = [['Ha', 1], ['Ha', 2], ['OIII', 3]] as const;
/** ASIAIR flats with the rotator angle it writes in the name: two rotations, one set each in the library. */
const ANGLED = [['16.0', 1], ['16.2', 2], ['196.0', 3]] as const;
const angledName = (angle: string, n: number) => `Flat_2.0s_Bin1_L_gain100_20261202-0623${n}0_${angle}deg_-8.0C_000${n}.fit`;
const flatName = (filter: string, n: number) => `Flat_170.0ms_Bin1_${filter}_gain100_20261202-0622${n}0_-8.0C_000${n}.fit`;

beforeAll(async () => {
  const dir = path.join(getArchiveDir(null), 'Plan', 'Flat');
  fs.mkdirSync(dir, { recursive: true });
  for (const [filter, n] of FLATS) fs.writeFileSync(path.join(dir, flatName(filter, n)), `flat-${filter}-${n}`);
  for (const [angle, n] of ANGLED) fs.writeFileSync(path.join(dir, angledName(angle, n)), `flat-${angle}-${n}`);

  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use('/api/v1/library', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

/** Asks for a link, downloads the zip and returns its name and entries. */
async function download(body: unknown): Promise<{ status: number; filename?: string; entries?: string[] }> {
  const link = await fetch(`${baseUrl}/api/v1/library/calibrations/download/link`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
  });
  const env = await link.json() as { data?: { url: string; filename: string } };
  if (!link.ok || !env.data) return { status: link.status };
  const zip = await fetch(`${baseUrl}${env.data.url}`);
  const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'neb-share-')), 'set.zip');
  fs.writeFileSync(file, Buffer.from(await zip.arrayBuffer()));
  const { entries } = await readZipDirectory(file);
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  return { status: zip.status, filename: env.data.filename, entries: entries.map(e => e.name).sort() };
}

describe('calibration download of the stacking plan\'s share of a set', () => {
  it('the plan splits the set of flats by filter, under one key', async () => {
    const shares = (await listCalibrationCandidates()).filter(c => c.type === 'flat' && c.exposureSec !== 2);
    expect(shares.map(c => [c.filter, c.fileCount])).toEqual([['Ha', 2], ['OIII', 1]]);
    expect(new Set(shares.map(c => c.key)).size).toBe(1);
  });

  it('with a share, the zip holds that filter\'s flats only, named as the plan names the share', async () => {
    const [ha, oiii] = (await listCalibrationCandidates()).filter(c => c.type === 'flat' && c.exposureSec !== 2);
    const sel = { scope: ha.scope, folderName: ha.folderName, key: ha.key };

    const haZip = await download({ ...sel, share: { filter: ha.filter, cameraAngleDeg: ha.cameraAngleDeg ?? null } });
    expect(haZip).toEqual({ status: 200, filename: `${ha.name}.zip`, entries: [flatName('Ha', 1), flatName('Ha', 2)] });

    const oiiiZip = await download({ ...sel, share: { filter: 'OIII' } });
    expect(oiiiZip).toEqual({ status: 200, filename: `${oiii.name}.zip`, entries: [flatName('OIII', 3)] });
  });

  it('without a share, the whole set as before', async () => {
    const [ha] = (await listCalibrationCandidates()).filter(c => c.type === 'flat' && c.exposureSec !== 2);
    const whole = await download({ scope: ha.scope, folderName: ha.folderName, key: ha.key });
    expect(whole.status).toBe(200);
    expect(whole.entries).toEqual(FLATS.map(([f, n]) => flatName(f, n)).sort());
  });

  it('a share the set does not have is not found, and a malformed one is refused', async () => {
    const [ha] = (await listCalibrationCandidates()).filter(c => c.type === 'flat' && c.exposureSec !== 2);
    const sel = { scope: ha.scope, folderName: ha.folderName, key: ha.key };
    expect((await download({ ...sel, share: { filter: 'SII' } })).status).toBe(404);
    expect((await download({ ...sel, share: { filter: 12 } })).status).toBe(400);
  });

  it('ASIAIR flats of two rotator angles: each angle\'s share, with its angle, gets its own flats only', async () => {
    const shares = (await listCalibrationCandidates()).filter(c => c.type === 'flat' && c.exposureSec === 2);
    expect(shares.map(c => [c.cameraAngleDeg, c.fileCount])).toEqual([[16, 2], [196, 1]]);
    for (const c of shares) {
      const zip = await download({ scope: c.scope, folderName: c.folderName, key: c.key,
        share: { filter: c.filter, cameraAngleDeg: c.cameraAngleDeg ?? null } });
      expect(zip.status).toBe(200);
      expect(zip.filename).toBe(`${c.name}.zip`);
      expect(zip.entries).toEqual(ANGLED.filter(([a]) => Math.abs(Number(a) - (c.cameraAngleDeg ?? 0)) < 1)
        .map(([a, n]) => angledName(a, n)).sort());
    }
  });
});

describe('the Calibration Library list names each share of a set (nebulis-app/nebulis#139)', () => {
  type Share = { name: string; filter: string | null; cameraAngleDeg: number | null; fileCount: number; bytes: number; fileNames: string[] };
  type Set = { key: string; exposureSec: number | null; files: Array<{ name: string }>; shares?: Share[] };
  async function listedSets(): Promise<Array<{ scope: string | null; folderName: string; set: Set }>> {
    const res = await fetch(`${baseUrl}/api/v1/library/calibrations`);
    const env = await res.json() as { data: { groups: Array<{ scope: string | null; folderName: string; settingsGroups: Set[] }> } };
    return env.data.groups.flatMap(g => g.settingsGroups.map(set => ({ scope: g.scope, folderName: g.folderName, set })));
  }

  it('lists the plan\'s shares of a set of several filters, with the plan\'s names', async () => {
    const sets = (await listedSets()).filter(s => s.set.shares);
    // The Ha + OIII set; the two rotator angles are a set each already, of one share.
    expect(sets).toHaveLength(1);
    const { set } = sets[0];
    const ofSet = (await listCalibrationCandidates()).filter(c => c.type === 'flat' && c.key === set.key);
    expect(set.shares!.map(s => [s.name, s.filter, s.cameraAngleDeg, s.fileCount]))
      .toEqual(ofSet.map(c => [c.name, c.filter, c.cameraAngleDeg ?? null, c.fileCount]));
    expect(set.shares!.map(s => s.filter)).toEqual(['Ha', 'OIII']);
    // Every file of the set is in one share, once.
    expect(set.shares!.flatMap(s => s.fileNames).sort()).toEqual(set.files.map(f => f.name).sort());
    expect(set.shares!.reduce((n, s) => n + s.bytes, 0)).toBeGreaterThan(0);
  });

  it('each listed share downloads its own files only, by filter alone', async () => {
    const { scope, folderName, set } = (await listedSets()).find(s => s.set.shares)!;
    for (const share of set.shares!) {
      const zip = await download({ scope, folderName, key: set.key, share: { filter: share.filter, cameraAngleDeg: share.cameraAngleDeg } });
      expect(zip.status).toBe(200);
      expect(zip.filename).toBe(`${share.name}.zip`);
      expect(zip.entries).toEqual(share.fileNames.map(n => n.split('/').pop()).sort());
    }
  });

  it('a set of one share has no shares', async () => {
    const one = (await listedSets()).filter(s => !s.set.shares);
    expect(one.length).toBeGreaterThan(0);
    for (const s of one) expect(s.set.shares).toBeUndefined();
  });
});

// nebulis-app/nebulis#153: a DWARF CALI_FRAME flat names no filter and no frame type; the copy handed out for stacking does.
describe("the copies' FILTER and IMAGETYP (fits)", () => {
  it('accepts fits missing, null or set, and only the link carries it', async () => {
    const [ha] = (await listCalibrationCandidates()).filter(c => c.type === 'flat' && c.exposureSec !== 2);
    const sel = { scope: ha.scope, folderName: ha.folderName, key: ha.key, share: { filter: 'Ha' } };
    for (const fits of [undefined, null, { frameType: 'flat', filter: 'Ha' }, { frameType: null, filter: null }]) {
      const res = await download({ ...sel, fits });
      expect(res.status, JSON.stringify(fits)).toBe(200);
      expect(res.entries).toEqual([flatName('Ha', 1), flatName('Ha', 2)]);
    }
    expect((await download({ ...sel, fits: { frameType: 'stack' } })).status).toBe(400);
  });

  it("writes the flat's filter and type into a real FITS flat, at the same size", async () => {
    const cards = ['SIMPLE  =                    T', 'BITPIX  =                   16', 'NAXIS   =                    0', "BAYERPAT= 'RGGB'"];
    const header = (cards.map(c => c.padEnd(80)).join('') + 'END'.padEnd(80)).padEnd(2880);
    const original = Buffer.concat([Buffer.from(header, 'latin1'), Buffer.alloc(2880, 5)]);
    const dir = path.join(getArchiveDir(null), 'CALI_FRAME', 'flat', 'cam_0');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, 'flat_gain_2_bin_1_ir_2.fits'), original);

    const flat = (await listCalibrationCandidates()).find(c => c.type === 'flat' && c.folderName === 'CALI_FRAME')!;
    expect(flat.filter).toBe('HO');
    const link = await fetch(`${baseUrl}/api/v1/library/calibrations/download/link`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ scope: flat.scope, folderName: flat.folderName, key: flat.key, share: { filter: 'HO' }, fits: { frameType: 'flat', filter: 'HO' } }),
    });
    const { data } = await link.json() as { data: { url: string } };
    expect(data.url).toContain('frameType=flat');
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'neb-fits-')), 'set.zip');
    fs.writeFileSync(file, Buffer.from(await (await fetch(`${baseUrl}${data.url}`)).arrayBuffer()));
    const { entries } = await readZipDirectory(file);
    const { openZipEntryStream } = await import('../../server/lib/library/zipReader');
    const chunks: Buffer[] = [];
    for await (const c of await openZipEntryStream(file, entries[0])) chunks.push(c as Buffer);
    const copy = Buffer.concat(chunks);
    expect(copy.length).toBe(original.length);
    const text = copy.subarray(0, 2880).toString('latin1');
    expect(text).toContain("FILTER  = 'HO      '");
    expect(text).toContain("IMAGETYP= 'Flat Field'");
    expect(copy.subarray(2880).equals(original.subarray(2880))).toBe(true);
    // The library's file is untouched.
    expect(fs.readFileSync(path.join(dir, 'flat_gain_2_bin_1_ir_2.fits')).equals(original)).toBe(true);
  });
});
