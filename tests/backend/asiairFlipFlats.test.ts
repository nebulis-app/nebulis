import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-asiair-flip-flats-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { buildStackingPlan } from '../../server/lib/library/stackingExport';
import { updateSettingsData } from '../../server/lib/telescopes';
import { ASIAIR_FRAMES, writeAsiairFits } from './helpers/asiairFixtures';

/**
 * The night of 2026-11-07 as the library has it: NGC 891's lights at 185° before the meridian flip and at 4° after
 * it, and the flats shot at the end of the night, at 4°. The camera never turned on the telescope, so those flats
 * calibrate the whole night. A second object shot only at 185°, with no flip, keeps the warning.
 */

const FLIPPED = 'NGC891';
const STILL = 'NGC7331';

beforeAll(() => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  const addLight = (object: string, label: string, date: string, time: string, angle: number, seq: number) => {
    const name = `Light_${label}_150.0s_Bin1_None_gain100_${date.replaceAll('-', '')}-${time}_${angle}deg_-8.0C_${String(seq).padStart(4, '0')}`;
    writeAsiairFits(path.join(LIBRARY_DIR, object), 'lightNone', { name, set: { ROTATOR: String(angle) } });
    recordLibraryFile({ objectId: object, folderName: object, fileName: `${name}.fit`, role: 'sub', captureDate: date, captureTime: time });
  };
  for (const [object, name] of [[FLIPPED, 'NGC 891'], [STILL, 'NGC 7331']]) {
    stmts.upsertObject.run(object, object, 0, new Date().toISOString(), 0, null, object, name, null, null, null, null, null, null, null);
  }
  addLight(FLIPPED, 'NGC 891', '2026-11-07', '232108', 185, 1);
  addLight(FLIPPED, 'NGC 891', '2026-11-07', '233500', 185, 2);
  addLight(FLIPPED, 'NGC 891', '2026-11-08', '030730', 4, 3);
  addLight(FLIPPED, 'NGC 891', '2026-11-08', '034526', 4, 4);
  addLight(STILL, 'NGC 7331', '2026-11-07', '210000', 185, 1);
  addLight(STILL, 'NGC 7331', '2026-11-07', '211000', 185, 2);

  const flats = path.join(LIBRARY_DIR, '_archive', '_unscoped', 'Flats');
  for (const seq of [1, 2]) {
    writeAsiairFits(flats, 'flat', { name: ASIAIR_FRAMES.flat.replace(/_0094$/, `_${String(seq).padStart(4, '0')}`), set: { ROTATOR: '4' } });
  }
});

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('flats on a night with a meridian flip', () => {
  it('calibrate the lights on both sides of the flip, with no angle warning', async () => {
    const { plan } = await buildStackingPlan(FLIPPED, ['2026-11-07']);
    expect(plan.groups.map(g => g.cameraAngleDeg).sort((a, b) => Number(a) - Number(b))).toEqual([4, 185]);
    for (const g of plan.groups) {
      expect(g.flat).toMatchObject({ cameraAngleDeg: 4 });
      expect(g.issues.map(i => i.code)).not.toContain('flat_other_angle');
      expect(g).not.toHaveProperty('flippedAngleDeg');
    }
  });

  it('still warn on a night that did not flip', async () => {
    const { plan } = await buildStackingPlan(STILL, ['2026-11-07']);
    expect(plan.groups).toHaveLength(1);
    expect(plan.groups[0].flat).toMatchObject({ cameraAngleDeg: 4 });
    expect(plan.groups[0].issues.map(i => i.code)).toContain('flat_other_angle');
  });
});
