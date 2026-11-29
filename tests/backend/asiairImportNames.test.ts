import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'fs';
import path from 'path';
import { vi } from 'vitest';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads
// (paths.ts captures them at import time). Mirrors genericSmbImport.test.ts.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-asiair-names-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import os from 'os';
import { runImport, claimImportLock, releaseImportLock } from '../../server/lib/library/import';
import { getLocalSessions } from '../../server/lib/library/observations';
import { getLibraryFilesForObject } from '../../server/lib/library/libraryFiles';
import { createProfile, updateSettingsData } from '../../server/lib/telescopes';
import { clearAsiairRootCache } from '../../server/lib/walkers/asiairWalker';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';

/**
 * End-to-end proof that an ASIAIR tree round-trips through a real import: the
 * frame-type-first layout resolves to objects, frames land as sub-frames with
 * their original names, Live output lands as a finished image, and calibration
 * goes to the archive instead of the object model.
 */

/**
 * File names the ASIAIR app can write, imported end to end: a decimal camera angle (a ZWO CAA rotator), the app's
 * Custom Suffix, and, as a safety net, a name the pattern does not know at all, which gets its night from the
 * frame's DATE-OBS. Before, the last two were typed 'other' with no date: filed at object level, no session.
 */
let sharePath: string;

const ANGLE = 'Light_NGC 869_60.0s_Bin1_None_gain100_20261128-231524_16.0deg_-8.1C_0001.fit';
const SUFFIX = 'Light_NGC 869_60.0s_Bin1_None_gain100_20261128-231625_15.9deg_-8.1C_TEST_1_0002.fit';
// A name no rule reads (a future firmware, a renamed file): only the header can date it.
const UNKNOWN = 'Light_NGC 869_60.0s_Bin1_None_gain100_frame_0003.fit';

/** A minimal FITS file: one header with the cards given, then one block of data. */
function fits(cards: Record<string, string>): Buffer {
  const lines = ['SIMPLE  =                    T', 'BITPIX  =                   16', 'NAXIS   =                    2',
    'NAXIS1  =                    8', 'NAXIS2  =                    8',
    ...Object.entries(cards).map(([k, v]) => `${k.padEnd(8)}= ${v}`), 'END'];
  const header = Buffer.alloc(2880, ' ');
  header.write(lines.map(l => l.padEnd(80).slice(0, 80)).join(''), 'latin1');
  return Buffer.concat([header, Buffer.alloc(2880, 0)]);
}

function seedShare(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-asiair-names-share-'));
  const dir = path.join(root, 'Plan', 'Light', 'NGC 869');
  fs.mkdirSync(dir, { recursive: true });
  // Site in Paris (UTC+1 in November). 22:14 UTC is 23:14 local on the 28th; 00:40 UTC on the 29th is 01:40 local,
  // still the night of the 28th.
  const site = { SITELAT: "'48 51 00'", SITELONG: "'2 21 00'" };
  fs.writeFileSync(path.join(dir, ANGLE), fits({ ...site, "DATE-OBS": "'2026-11-28T22:14:22.412233'" }));
  fs.writeFileSync(path.join(dir, SUFFIX), fits({ ...site, "DATE-OBS": "'2026-11-28T22:15:23.000000'" }));
  fs.writeFileSync(path.join(dir, UNKNOWN), fits({ ...site, "DATE-OBS": "'2026-11-29T00:40:00.000000'" }));
  return root;
}

async function importShare(): Promise<void> {
  const profile = createProfile({ name: 'ASIAIR Test', kind: 'asiair', connectionType: 'local', localPath: sharePath });
  expect(claimImportLock()).toBe(true);
  try {
    await runImport(undefined, undefined, { telescopeId: profile.id });
  } finally {
    releaseImportLock();
  }
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests')));
});
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  db.prepare('DELETE FROM libraryFiles').run();
  db.prepare('DELETE FROM libraryObjects').run();
  db.prepare('DELETE FROM librarySessions').run();
  db.prepare('DELETE FROM libraryDeletedSessions').run();
  db.prepare('DELETE FROM telescopeProfiles').run();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true, importJpg: true, importFits: true, importThumbnails: true });
  clearAsiairRootCache();
  sharePath = seedShare();
});

describe('ASIAIR file names the app can write', () => {
  it('imports every frame of the night as a sub-frame', async () => {
    await importShare();
    const byName = new Map(getLibraryFilesForObject('NGC869').map(r => [r.fileName, r]));
    expect([...byName.keys()].sort()).toEqual([ANGLE, SUFFIX, UNKNOWN].sort());
    for (const name of [ANGLE, SUFFIX, UNKNOWN]) expect(byName.get(name)?.role).toBe('sub');
  });

  it('files the decimal-angle and suffixed frames under their night, from the name', async () => {
    await importShare();
    const byName = new Map(getLibraryFilesForObject('NGC869').map(r => [r.fileName, r]));
    expect(byName.get(ANGLE)).toMatchObject({ captureDate: '2026-11-28', captureTime: '231524' });
    expect(byName.get(SUFFIX)).toMatchObject({ captureDate: '2026-11-28', captureTime: '231625' });
    expect(byName.get(ANGLE)?.relPath).toMatch(/^NGC869\/2026-11-28_[^/]+\//);
    expect(byName.get(SUFFIX)?.relPath).toMatch(/^NGC869\/2026-11-28_[^/]+\//);
  });

  it('dates a frame whose name it cannot read from DATE-OBS, on the same night', async () => {
    await importShare();
    const unknown = getLibraryFilesForObject('NGC869').find(r => r.fileName === UNKNOWN);
    expect(unknown?.captureDate).toBeNull();
    expect(unknown?.sessionDateOverride).toBe('2026-11-28');
  });

  it('makes one session for the night, on the telescope', async () => {
    await importShare();
    const sessions = getLocalSessions('NGC869');
    expect(sessions.map(s => s.date)).toEqual(['2026-11-28']);
    const row = db.prepare<[string], { telescopeId: string | null }>('SELECT telescopeId FROM librarySessions WHERE objectId = ?').get('NGC869');
    expect(row?.telescopeId).toBeTruthy();
  });
});
