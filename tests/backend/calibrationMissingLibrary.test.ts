/**
 * The calibration missing alert through the real library: a block planned in the Planner, lights on disk read by the
 * stacking export's own match, an empty calibration library and a webhook. calibrationMissingAlert.test.ts covers the
 * rules with stand-in sources; this one checks that the library's sources feed them as the alert expects.
 */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-calibration-missing-library-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { create as createPlannedSession } from '../../server/lib/plannedSessions';
import { _setRetryDelayForTests } from '../../server/lib/alerts/delivery';
import { runCalibrationMissingAlert } from '../../server/lib/alerts/calibrationMissing';
import { createAlertChannel, setAlertConfig } from '../../server/lib/alerts/store';
import { createSite, setActiveSite } from '../../server/lib/observingSites';

const NIGHT = '2026-11-20';
/** 18:00 in Chicago on the 27th, after the 17:00 evening check. */
const EVENING = new Date('2026-11-28T00:00:00Z');

const card = (k: string, v: string) => `${k.padEnd(8)}= ${v.padStart(20)}`.padEnd(80);
const str = (k: string, v: string) => `${k.padEnd(8)}= '${v}'`.padEnd(80);

/** A header-only light from an ASI2600MM on a RedCat 51 (the plan never reads pixels). */
function light(filter: string): Buffer {
  let header = [
    card('SIMPLE', 'T'), card('BITPIX', '16'), card('NAXIS', '2'), card('NAXIS1', '6248'), card('NAXIS2', '4176'),
    card('XPIXSZ', '3.76'), str('INSTRUME', 'ZWO ASI2600MM Pro'), str('TELESCOP', 'RedCat 51'), card('FOCALLEN', '250'),
    card('EXPTIME', '300'), card('GAIN', '100'), card('OFFSET', '50'), card('XBINNING', '1'), card('CCD-TEMP', '-10'),
    str('FILTER', filter), str('IMAGETYP', 'Light'), 'END'.padEnd(80),
  ].join('');
  header = header.padEnd(Math.ceil(header.length / 2880) * 2880);
  return Buffer.concat([Buffer.from(header, 'ascii'), Buffer.alloc(2880)]);
}

function addLight(name: string, filter: string): void {
  const dir = path.join(LIBRARY_DIR, 'NGC6888');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, name), light(filter));
  recordLibraryFile({ objectId: 'NGC6888', folderName: 'NGC6888', fileName: name, role: 'sub', captureDate: NIGHT, captureTime: '223000' });
}

let receiver: http.Server;
let base: string;
const received: Record<string, unknown>[] = [];

beforeAll(async () => {
  _setRetryDelayForTests(5);
  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { received.push(JSON.parse(body || '{}')); res.end(); });
  });
  await new Promise<void>(r => receiver.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;

  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  stmts.upsertObject.run('NGC6888', 'NGC6888', 0, new Date().toISOString(), 0, null, 'NGC6888', 'Crescent', null, null, null, null, null, null, null);
  // The header says "Ha"; the Planner block below says "H-alpha". The aliases make them one filter.
  for (let i = 1; i <= 3; i++) addLight(`Light_NGC6888_300.0s_Bin1_Ha_gain100_20261120-22${i}000_-10.0C_000${i}.fit`, 'Ha');
  for (let i = 1; i <= 2; i++) addLight(`Light_NGC6888_300.0s_Bin1_OIII_gain100_20261120-23${i}000_-10.0C_000${i}.fit`, 'OIII');
  db.prepare('INSERT OR IGNORE INTO librarySessions (objectId, date) VALUES (?, ?)').run('NGC6888', NIGHT);

  setActiveSite(createSite({ name: 'Backyard', latitude: 41.9, longitude: -87.6, timezone: 'America/Chicago' }).id);
  setAlertConfig({ clearNight: { checkTime: '17:00' } });
  createAlertChannel({ name: 'hook', kind: 'webhook', url: `${base}/hook`, events: ['calibration.missing'] });
  // Tonight, 20:00 to 23:00 in Chicago, through Ha only, under the alias.
  createPlannedSession({
    objectId: 'NGC6888', objectName: 'Crescent Nebula', ra: 303.0, dec: 38.35,
    startTime: '2026-11-28T02:00:00Z', endTime: '2026-11-28T05:00:00Z', filter: 'H-alpha',
  });
});

afterAll(async () => {
  await new Promise<void>(r => receiver.close(() => r()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('the calibration missing alert, from the library', () => {
  it('sends the darks and flats tonight\'s Ha block needs, from its last night, and nothing for OIII', async () => {
    expect(await runCalibrationMissingAlert(EVENING)).toBe(1);
    expect(received).toHaveLength(1);
    const alert = received[0]!;
    expect(alert).toMatchObject({ event: 'calibration.missing', title: 'Calibration missing for Crescent Nebula tonight' });
    const lines = String(alert.message).split('\n');
    expect(lines).toEqual([
      'Darks: 300 s, gain 100, offset 50, -10 °C, ZWO ASI2600MM Pro (for Crescent Nebula)',
      expect.stringMatching(/^Flats: Ha, .*ZWO ASI2600MM Pro \(for Crescent Nebula\)$/),
    ]);
    expect(String(alert.message)).not.toContain('OIII');
    // Once a night.
    expect(await runCalibrationMissingAlert(new Date(EVENING.getTime() + 3600_000))).toBe(0);
  });
});
