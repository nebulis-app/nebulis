import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-asiair-plan-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { buildStackingPlan, buildExportEntries } from '../../server/lib/library/stackingExport';
import { updateSettingsData } from '../../server/lib/telescopes';
import { ASIAIR_FRAMES, writeAsiairFits } from './helpers/asiairFixtures';

/**
 * A stacking plan for one ASIAIR night with a meridian flip: lights at 184°
 * before it and at 3° and 4° after it, flats at both angles in one library
 * bundle, and darks and bias whose headers carry an offset. Headers are the
 * real ones of tests/fixtures/asiair.
 */

const NIGHT = '2026-11-07';
const OBJECT = 'NGC891';

beforeAll(() => {
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  stmts.upsertObject.run(OBJECT, OBJECT, 0, new Date().toISOString(), 0, null, OBJECT, 'NGC 891', null, null, null, null, null, null, null);

  const lightDir = path.join(LIBRARY_DIR, OBJECT);
  const addLight = (date: string, time: string, angle: number, seq: number) => {
    const name = `Light_NGC 891_150.0s_Bin1_None_gain100_${date.replaceAll('-', '')}-${time}_${angle}deg_-8.0C_${String(seq).padStart(4, '0')}`;
    writeAsiairFits(lightDir, 'lightNone', { name, set: { ROTATOR: String(angle) } });
    recordLibraryFile({ objectId: OBJECT, folderName: OBJECT, fileName: `${name}.fit`, role: 'sub', captureDate: date, captureTime: time });
  };
  addLight(NIGHT, '220000', 184, 1);
  addLight(NIGHT, '221000', 184, 2);
  // After the flip, past midnight; the rotator landed on 3° once and 4° once, which is one rotation.
  addLight('2026-11-08', '010000', 3, 3);
  addLight('2026-11-08', '011000', 4, 4);

  const cal = path.join(LIBRARY_DIR, '_archive', '_unscoped');
  const flatName = (angle: number, seq: number) => ASIAIR_FRAMES.flat.replace('_4deg_', `_${angle}deg_`).replace(/_0094$/, `_${String(seq).padStart(4, '0')}`);
  for (const [angle, seq] of [[4, 1], [4, 2], [184, 3], [184, 4], [184, 5]]) {
    writeAsiairFits(path.join(cal, 'Flats'), 'flat', { name: flatName(angle, seq), set: { ROTATOR: String(angle) } });
  }
  // Darks for these 150 s lights, at another offset: no match. Bias at the lights' offset.
  writeAsiairFits(path.join(cal, 'Darks'), 'dark', { name: ASIAIR_FRAMES.dark.replace('120.0s', '150.0s'), set: { OFFSET: '30' } });
  writeAsiairFits(path.join(cal, 'Bias'), 'bias');
});

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

describe('stacking plan for an ASIAIR night with a meridian flip', () => {
  it('splits the lights by rotation and gives each its own flats', async () => {
    const { plan } = await buildStackingPlan(OBJECT, [NIGHT]);
    expect(plan.groups.map(g => [g.cameraAngleDeg, g.frames]).sort((x, y) => Number(x[0]) - Number(y[0]))).toEqual([[3, 2], [184, 2]]);
    const byAngle = Object.fromEntries(plan.groups.map(g => [g.cameraAngleDeg, g]));
    // The library keeps all five flats in one bundle; the plan splits them by angle.
    expect(byAngle[184].flat).toMatchObject({ cameraAngleDeg: 184, fileCount: 3 });
    expect(byAngle[184].flat?.name).toMatch(/_184deg$/);
    expect(byAngle[3].flat).toMatchObject({ cameraAngleDeg: 4, fileCount: 2 });
    expect(byAngle[3].flat?.name).toMatch(/_4deg$/);
    expect(byAngle[3].issues.map(i => i.code)).not.toContain('flat_other_angle');
  });

  it('reads the offset of the lights and of each bundle, and names the mount apart from the telescope', async () => {
    const { plan } = await buildStackingPlan(OBJECT, [NIGHT]);
    for (const g of plan.groups) {
      expect(g).toMatchObject({ offset: 15, telescope: null, mount: 'ZWO AM3N', camera: 'ZWO ASI585MC Air' });
      // The darks are at offset 30: refused. The bias is at 15.
      expect(g.dark).toBeNull();
      expect(g.issues).toContainEqual(expect.objectContaining({ code: 'no_dark', severity: 'error' }));
      // The closest darks are named, with the offset that keeps them out.
      expect(g.issues.find(i => i.code === 'no_dark')?.nearest?.differs).toEqual([{ field: 'offset', light: 15, set: 30 }]);
      expect(g.bias).toMatchObject({ type: 'bias' });
    }
  });

  it('exports each rotation\'s flats with its own lights', async () => {
    const data = await buildStackingPlan(OBJECT, [NIGHT]);
    const names = buildExportEntries(data, 'siril', 'out').map(e => e.name).filter(n => n.includes('/flats/'));
    expect(names.filter(n => n.includes('_184deg_'))).toHaveLength(3);
    expect(names.filter(n => n.includes('_4deg_'))).toHaveLength(2);
  });
});
