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
