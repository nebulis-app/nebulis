import { describe, it, expect, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

// Redirect DATA_DIR to a temp dir before any server module loads (paths.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-stackintegration-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { getNightCards } from '../../server/lib/library/observations';
import { getIntegrationBreakdownAsync } from '../../server/lib/library/integration';
import { saveCaptureInfo } from '../../server/lib/library/captureInfo';

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const OBJECT_ID = 'M31';

/** A Seestar stack as the device names it, dropped flat in the object folder with its libraryFiles row. */
function seedStack(fileName: string, captureDate: string, captureTime: string): void {
  const dir = path.join(LIBRARY_DIR, OBJECT_ID);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, fileName), 'x'.repeat(64));
  recordLibraryFile({
    objectId: OBJECT_ID, folderName: OBJECT_ID, sessionFolder: null, fileName, originalName: fileName,
    role: 'stacked', captureDate, captureTime, bytes: 64,
  });
}

describe('a night with no sidecar and no sub-frames reads its integration from the stacked files', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM captureInfo WHERE objectId = ?').run(OBJECT_ID);
    fs.rmSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true, force: true });
    stmts.upsertObject.run(
      OBJECT_ID, OBJECT_ID, 0, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null,
    );
  });

  it('sums frames × exposure over the stacks, counting the JPEG, FITS and thumbnail of one stack once', async () => {
    seedStack('Stacked_120_M 31_10.0s_IRCUT_20261005-220000.jpg', '2026-10-05', '220000');
    seedStack('Stacked_120_M 31_10.0s_IRCUT_20261005-220000.fit', '2026-10-05', '220000');
    seedStack('Stacked_120_M 31_10.0s_IRCUT_20261005-220000_thn.jpg', '2026-10-05', '220000');
    seedStack('Stacked_30_M 31_20.0s_IRCUT_20261005-233000.jpg', '2026-10-05', '233000');

    const [night] = await getNightCards(OBJECT_ID);
    expect(night.date).toBe('2026-10-05');
    expect(night.subFrameCount).toBe(0);
    expect(night.integrationSec).toBe(120 * 10 + 30 * 20);
    expect(night.framesStacked).toBe(150);
  });

  it('leaves integration unknown for a stack whose name carries no frame count', async () => {
    seedStack('stacked.jpg', '2026-10-06', '220000');
    const [night] = await getNightCards(OBJECT_ID);
    expect(night.integrationSec).toBeNull();
    expect(night.framesStacked).toBeNull();
  });

  it('reads the stacks when only some of the night\'s sub-frames were synced', async () => {
    seedStack('Stacked_120_M 31_10.0s_IRCUT_20261005-220000.jpg', '2026-10-05', '220000');
    seedStack('Light_M 31_10.0s_IRCUT_20261005-220010.fit', '2026-10-05', '220010');

    const [night] = await getNightCards(OBJECT_ID);
    expect(night.integrationSec).toBe(1200);
    expect(night.framesStacked).toBe(120);
  });

  const nights = async () => Object.fromEntries((await getNightCards(OBJECT_ID)).map(s => [s.date, s.integrationSec]));

  it('credits a re-stack only with the frames its night did not already have', async () => {
    seedStack('Stacked_120_M 31_10.0s_IRCUT_20261005-220000.fit', '2026-10-05', '220000');
    seedStack('DSO_Stacked_500_M 31_10.0s_20261005_230000.fit', '2026-10-05', '230000');

    const [night] = await getNightCards(OBJECT_ID);
    expect(night.integrationSec).toBe(5000);
    expect(night.framesStacked).toBe(500);
  });

  it('credits a re-stack made the next morning with only what is new', async () => {
    seedStack('Stacked_120_M 31_10.0s_IRCUT_20261005-220000.fit', '2026-10-05', '220000');
    seedStack('DSO_Stacked_120_M 31_10.0s_20261006_075300.fit', '2026-10-06', '075300');

    expect(await nights()).toEqual({ '2026-10-05': 1200 });
  });

  it('counts a DSO_Stacked re-stack when it is the only record of the night', async () => {
    seedStack('DSO_Stacked_500_M 31_10.0s_20261005_230000.fit', '2026-10-05', '230000');

    const [night] = await getNightCards(OBJECT_ID);
    expect(night.integrationSec).toBe(5000);
    expect(night.framesStacked).toBe(500);
  });
});

describe('a night with no picture', () => {
  beforeEach(() => {
    db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM captureInfo WHERE objectId = ?').run(OBJECT_ID);
    fs.rmSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true, force: true });
    stmts.upsertObject.run(
      OBJECT_ID, OBJECT_ID, 0, new Date().toISOString(), 0, null,
      null, null, null, null, null, null, null, null, null,
    );
    // One real night, one that kept only the preview thumbnail, one the telescope only wrote a record for.
    seedStack('Stacked_100_M 31_10.0s_IRCUT_20261005-220000.jpg', '2026-10-05', '220000');
    seedStack('Stacked_50_M 31_10.0s_IRCUT_20261006-220000_thn.jpg', '2026-10-06', '220000');
    saveCaptureInfo({
      objectId: OBJECT_ID, sessionFolder: 'gone', sessionDate: '2026-10-07', exposureSec: 60, framesStacked: 90,
      gain: null, filter: null, binning: null, framesTaken: null, framesPlanned: null, minTempC: null, maxTempC: null,
      raHours: null, decDeg: null, target: null, sourceRelPath: null,
    });
  });

  it('is marked on the session, so the page does not count it', async () => {
    const pictured = Object.fromEntries((await getNightCards(OBJECT_ID)).map(s => [s.date, s.hasPicture]));
    expect(pictured['2026-10-05']).toBe(true);
    expect(pictured['2026-10-06']).toBe(false);
  });

  it("adds no time to the integration card, even with the telescope's record of it", async () => {
    expect(await getIntegrationBreakdownAsync(OBJECT_ID)).toMatchObject({ totalExposureSec: 1000, totalFrames: 100 });
  });
});

describe('a night whose sub-frames are longer than its stack', () => {
  it('takes frames and time from the same record, and counts the frames a Seestar rejected', async () => {
    db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(OBJECT_ID);
    db.prepare('DELETE FROM captureInfo WHERE objectId = ?').run(OBJECT_ID);
    fs.rmSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true, force: true });
    fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true });
    seedStack('Stacked_2_M31_30.0s_IRCUT_20261005-220500.jpg', '2026-10-05', '220500');
    for (const name of ['Light_M31_30.0s_IRCUT_20261005-220000.fit', 'Light_M31_30.0s_IRCUT_20261005-220100.fit', 'Light_M31_30.0s_IRCUT_failed_20261005-220200.fit']) {
      fs.writeFileSync(path.join(LIBRARY_DIR, OBJECT_ID, name), 'SIMPLE  =                    T'.padEnd(80) + 'END'.padEnd(2800));
      recordLibraryFile({
        objectId: OBJECT_ID, folderName: OBJECT_ID, sessionFolder: null, fileName: name, originalName: name,
        role: 'sub', captureDate: '2026-10-05', captureTime: '220000', bytes: 2880,
      });
    }
    const [night] = await getNightCards(OBJECT_ID);
    expect(night).toMatchObject({ integrationSec: 90, framesStacked: 3 });
  });
});
