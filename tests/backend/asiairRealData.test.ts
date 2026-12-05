import { describe, it, expect, afterAll, vi } from 'vitest';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-asiair-real-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { parseFilename } from '../../server/lib/telescopeFiles';
import { parseCalibrationFilename } from '../../server/lib/library/calibrationFolders';
import { parseFitsHeader } from '../../server/lib/fitsParser';
import { cameraAngleOf, offsetFromHeader, readLightSettings, rigFromHeader } from '../../server/lib/library/stackingExport';
import { deriveFromFits } from '../../server/lib/library/dateDerivation';
import { angleGroups, flippedAngle, matchGroup, pickDark, pickFlat, type CalCandidate, type LightGroupInput } from '../../server/lib/stackingMatch';
import { ASIAIR_FRAMES, writeAsiairFits, type AsiairFrame } from './helpers/asiairFixtures';

/**
 * Import and calibration matching against headers a real ASIAIR wrote (rig and
 * findings in tests/fixtures/asiair/README.md). The other ASIAIR tests use names
 * and stub file contents; these hold the code to what the device actually writes.
 */

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const dir = path.join(TEST_DATA_DIR, 'frames');
type Variant = { drop?: string[]; set?: Record<string, string> };
const headerOf = (frame: AsiairFrame, variant: Variant = {}) =>
  parseFitsHeader(fs.readFileSync(writeAsiairFits(dir, frame, variant))).values;
const settingsOf = (frame: AsiairFrame) => {
  const abs = writeAsiairFits(dir, frame);
  return readLightSettings(abs, path.basename(abs));
};

describe('ASIAIR file names, as the device writes them', () => {
  it('reads a light with gain and temperature in its name', () => {
    expect(parseFilename(`${ASIAIR_FRAMES.lightH}.fit`)).toMatchObject({
      type: 'sub', target: 'NGC 6888', exposure: '180.0s', filter: 'H', date: '2026-09-12', subIndex: 108,
    });
    expect(parseFilename(`${ASIAIR_FRAMES.lightNone}.fit`)).toMatchObject({
      type: 'sub', target: 'NGC 891', exposure: '150.0s', filter: 'None', subIndex: 79,
    });
  });

  it('reads the older form with neither gain nor temperature, and a camera angle past 180°', () => {
    expect(parseFilename(`${ASIAIR_FRAMES.lightNoGainInName}.fit`)).toMatchObject({
      type: 'sub', target: 'SH2-131', exposure: '180.0s', filter: 'H', date: '2026-08-08', subIndex: 91,
    });
    // Before the night's meridian flip the rotator stood at 184°.
    expect(parseFilename('Light_SH2-131_180.0s_Bin1_H_20260807-223833_184deg_0001.fit')).toMatchObject({
      type: 'sub', target: 'SH2-131', filter: 'H', date: '2026-08-07', subIndex: 1,
    });
  });

  it('reads calibration names: a flat in milliseconds, and darks and bias on the blank slot', () => {
    expect(parseCalibrationFilename(`${ASIAIR_FRAMES.flat}.fit`)).toMatchObject({
      exposureSec: 0.08, binning: 1, gain: 100, filterLabel: 'None', cameraAngleDeg: 4, sensorTempC: -8, sequence: 94,
    });
    expect(parseCalibrationFilename(`${ASIAIR_FRAMES.dark}.fit`)).toMatchObject({
      exposureSec: 120, binning: 1, gain: 100, filterLabel: 'Dark', cameraAngleDeg: 2, sensorTempC: -8, sequence: 9,
    });
    expect(parseCalibrationFilename(`${ASIAIR_FRAMES.bias}.fit`)).toMatchObject({
      exposureSec: 5, gain: 100, filterLabel: 'Dark', cameraAngleDeg: 2,
    });
  });
});

describe('ASIAIR headers', () => {
  it('give each light its filter, exposure, gain, binning and temperature', () => {
    expect(settingsOf('lightH')).toEqual({ filter: 'H', exposureSec: 180, gain: 200, binning: 1, sensorTempC: -8 });
    expect(settingsOf('lightNone')).toEqual({ filter: 'None', exposureSec: 150, gain: 100, binning: 1, sensorTempC: -8 });
  });

  it('fill in what the older names leave out', () => {
    // No gain or temperature in the name; the header has both.
    const s = settingsOf('lightNoGainInName');
    expect(s.gain).toBe(200);
    expect(s.sensorTempC).toBeCloseTo(-9.9, 1);
  });

  it('read underscore decimals from the name when the header lacks exposure and temperature', () => {
    const abs = writeAsiairFits(dir, 'lightH', {
      name: 'Light_NGC 6888_120_0s_Bin1_H_gain200_20260912-041308_3deg_-8_0C_0108',
      drop: ['EXPTIME', 'EXPOSURE', 'CCD-TEMP'],
    });
    const s = readLightSettings(abs, path.basename(abs));
    // These used to read 0 s (so no exposure) and 0 °C.
    expect(s.exposureSec).toBe(120);
    expect(s.sensorTempC).toBe(-8);
  });

  it('name the camera and the mount, and leave the telescope to the focal length', () => {
    // TELESCOP holds the mount on an ASIAIR: it is not the optics.
    expect(rigFromHeader(headerOf('lightH'))).toMatchObject({
      camera: 'ZWO ASI585MC Air', telescope: null, mount: 'ZWO AM3N', focalLengthMm: 610,
    });
    expect(rigFromHeader(headerOf('flat'))).toMatchObject({
      camera: 'ZWO ASI585MC Air', telescope: null, mount: 'ZWO AM3N', focalLengthMm: 609,
    });
    // Without the ASIAIR's CREATOR, TELESCOP is the telescope, as for every other capture app.
    const other = rigFromHeader(headerOf('lightH', { drop: ['CREATOR'] }));
    expect(other).toMatchObject({ telescope: 'ZWO AM3N', focalLengthMm: 610 });
    expect(other).not.toHaveProperty('mount');
  });

  it('give the offset and the camera angle', () => {
    expect(offsetFromHeader(headerOf('lightH'))).toBe(15);
    expect(offsetFromHeader(headerOf('lightH', { drop: ['OFFSET'], set: { BLKLEVEL: '20' } }))).toBe(20);
    expect(offsetFromHeader(headerOf('lightH', { drop: ['OFFSET'] }))).toBeNull();
    expect(cameraAngleOf(headerOf('lightH'), ASIAIR_FRAMES.lightH)).toBe(3);
    // The header wins over the name; the name stands in when the header has no ROTATOR.
    expect(cameraAngleOf(headerOf('lightH', { set: { ROTATOR: '184' } }), ASIAIR_FRAMES.lightH)).toBe(184);
    expect(cameraAngleOf(headerOf('lightH', { drop: ['ROTATOR'] }), 'Light_SH2-131_180.0s_Bin1_H_20260807-223833_184deg_0001.fit')).toBe(184);
    expect(cameraAngleOf(headerOf('lightH', { drop: ['ROTATOR'] }), 'Light_M31_180.0s_Bin1_H_20260807-223833_0001.fit')).toBeNull();
  });

  it('date a light in local time: DATE-OBS is UTC, the name is local', () => {
    const abs = writeAsiairFits(dir, 'lightH');
    // 02:10 UTC on 12 September is 04:10 in Paris (summer time); the name says 04:13, when the frame was saved.
    expect(deriveFromFits(abs, 'Europe/Paris')).toMatchObject({ date: '2026-09-12', source: 'fits', time: '041006' });
  });
});

describe('Calibration matching with ASIAIR headers', () => {
  const calibration = (frame: AsiairFrame, type: CalCandidate['type'], variant: Variant = {}, name: string = ASIAIR_FRAMES[frame]): CalCandidate => {
    const info = parseCalibrationFilename(`${name}.fit`)!;
    const header = headerOf(frame, variant);
    return {
      type, scope: null, folderName: 'Askar 91F', key: frame, name: ASIAIR_FRAMES[frame],
      exposureSec: info.exposureSec ?? null, gain: info.gain ?? null, binning: info.binning ?? null,
      sensorTempC: info.sensorTempC ?? null, filter: type === 'flat' ? info.filterLabel ?? null : null,
      capturedAt: info.capturedAt ?? null, isExpired: false, fileCount: 20, bytes: 0,
      rig: rigFromHeader(header), offset: offsetFromHeader(header),
      ...(type === 'flat' ? { cameraAngleDeg: info.cameraAngleDeg ?? cameraAngleOf(header, `${name}.fit`) } : {}),
    };
  };
  const group = (frame: AsiairFrame, night: string, variant: Variant = {}): LightGroupInput => {
    const s = settingsOf(frame);
    const header = headerOf(frame, variant);
    return {
      night, filter: s.filter, exposureSec: s.exposureSec, gain: s.gain, binning: s.binning, sensorTempC: s.sensorTempC,
      scope: null, rig: rigFromHeader(header), offset: offsetFromHeader(header),
      cameraAngleDeg: cameraAngleOf(header, ASIAIR_FRAMES[frame]),
    };
  };

  const flat = calibration('flat', 'flat');
  const dark120 = calibration('dark', 'dark');
  const bias = calibration('bias', 'bias');

  it('pairs broadband lights with the broadband (None) flats', () => {
    const { pick } = pickFlat(group('lightNone', '2026-11-07'), [flat], [], 1);
    expect(pick?.candidate.key).toBe('flat');
  });

  it('gives dual-band lights no flat from broadband flats', () => {
    // A flat through no filter does not correct a dual-band frame: the light is flagged instead.
    const { pick, issues } = pickFlat(group('lightH', '2026-09-11'), [flat], [], 1);
    expect(pick).toBeNull();
    expect(issues.map(i => i.code)).toContain('no_flat');
  });

  it('pairs darks by exposure and gain, and bias by gain, across the same camera', () => {
    // A 120 s dark at gain 100 suits neither the 150 s nor the 180 s lights.
    expect(pickDark(group('lightNone', '2026-09-23'), [dark120]).pick).toBeNull();
    const lights120 = { ...group('lightNone', '2026-09-23'), exposureSec: 120 };
    expect(pickDark(lights120, [dark120]).pick?.candidate.key).toBe('dark');
    expect(matchGroup(group('lightNone', '2026-09-23'), [bias], [], 1).bias?.candidate.key).toBe('bias');
    // Gain 200 lights get no gain-100 bias.
    expect(matchGroup(group('lightH', '2026-09-11'), [bias], [], 1).bias).toBeNull();
  });

  describe('camera angle', () => {
    it('keeps the angle to a tenth of a degree, from the header or a name with a decimal', () => {
      expect(cameraAngleOf({ ROTATOR: 15.8000001907349 }, 'x.fit')).toBe(15.8);
      expect(cameraAngleOf({}, 'Light_NGC 869_60.0s_Bin1_None_gain100_20261128-231524_16.0deg_-8.1C_0001.fit')).toBe(16);
      expect(cameraAngleOf({}, 'Light_NGC 869_60_0s_Bin1_None_gain100_20261128-231524_15_9deg_-8_1C_0001.fit')).toBe(15.9);
    });

    // The flat of 2026-11-08 at 4°, and the same flat renamed and re-headed as if shot at 184° and at 7°.
    const flatAt = (angle: number) => calibration('flat', 'flat', { set: { ROTATOR: String(angle) } },
      ASIAIR_FRAMES.flat.replace('_4deg_', `_${angle}deg_`));
    const lightsAt = (angle: number) => group('lightNone', '2026-11-07', { set: { ROTATOR: String(angle) } });

    it('picks the flat at the lights\' angle over one at another', () => {
      const at4 = { ...flatAt(4), key: 'at4' };
      const at184 = { ...flatAt(184), key: 'at184' };
      expect(pickFlat(lightsAt(184), [at4, at184], [], 1).pick?.candidate.key).toBe('at184');
      expect(pickFlat(lightsAt(4), [at184, at4], [], 1).pick?.candidate.key).toBe('at4');
      // Attached flats at another angle give way too.
      expect(pickFlat(lightsAt(184), [at184], [at4], 1).pick).toMatchObject({ source: 'matched', candidate: { key: 'at184' } });
    });

    it('uses a flat 180° away with a warning, since a meridian flip turns the angle and not the camera', () => {
      // Real NGC 891 frames of one night: 186deg before the flip, 5deg after, with the plate solution's CD matrix
      // flipping sign. The image turned on the sky; the camera did not turn on the telescope, so the 4° flat fits.
      const { pick, issues } = pickFlat(lightsAt(184), [flatAt(4)], [], 1);
      expect(pick).toMatchObject({ source: 'matched', candidate: { cameraAngleDeg: 4 } });
      expect(issues).toEqual([{ code: 'flat_other_angle', severity: 'warning', params: { bundle: ASIAIR_FRAMES.flat, delta: 180 } }]);
    });

    it('takes a flat 180° away with no warning on a night whose lights sit at both angles', () => {
      // The real night of 2026-11-07: 10 lights at 185deg before the flip, 86 at 4deg after, and flats at 4deg.
      const before = { ...lightsAt(185), flippedAngleDeg: flippedAngle(185, [185, 185, 4, 4]) };
      expect(before.flippedAngleDeg).toBe(4);
      const { pick, issues } = pickFlat(before, [flatAt(4)], [], 1);
      expect(pick).toMatchObject({ source: 'matched', candidate: { cameraAngleDeg: 4 } });
      expect(issues).toEqual([]);
      // Attached, it is taken as attached.
      expect(pickFlat(before, [], [flatAt(4)], 1)).toMatchObject({ pick: { source: 'attached' }, issues: [] });
      // Flats at the lights' own angle still come first.
      const at185 = { ...flatAt(185), key: 'at185' };
      expect(pickFlat(before, [flatAt(4), at185], [], 1).pick?.candidate.key).toBe('at185');
    });

    it('finds the flipped angle only within the tolerance of 180°', () => {
      expect(flippedAngle(4, [4, 185])).toBe(185);
      expect(flippedAngle(185, [4, 185])).toBe(4);
      expect(flippedAngle(359, [178, 359])).toBe(178);
      expect(flippedAngle(4, [4, 190])).toBeNull();
      expect(flippedAngle(4, [4, 94])).toBeNull();
      expect(flippedAngle(4, [4, null])).toBeNull();
      expect(flippedAngle(null, [4, 185])).toBeNull();
      // A night that did not flip keeps the warning.
      const { issues } = pickFlat({ ...lightsAt(184), flippedAngleDeg: flippedAngle(184, [184, 184]) }, [flatAt(4)], [], 1);
      expect(issues[0]).toMatchObject({ code: 'flat_other_angle' });
    });

    it('allows a rotator landing within the tolerance, not past it', () => {
      expect(pickFlat(lightsAt(6), [flatAt(4)], [], 1).pick).not.toBeNull();
      expect(pickFlat(lightsAt(2), [flatAt(4)], [], 1).pick).not.toBeNull();
      expect(pickFlat(lightsAt(359), [flatAt(1)], [], 1).pick).not.toBeNull();
      expect(pickFlat(lightsAt(6), [flatAt(4)], [], 1).issues).toEqual([]);
      const { pick, issues } = pickFlat(lightsAt(4), [flatAt(7)], [], 1);
      expect(pick).not.toBeNull();
      expect(issues[0]).toMatchObject({ code: 'flat_other_angle', severity: 'warning', params: { delta: 3 } });
    });

    it('matches as before when either side has no angle', () => {
      const noAngle = { ...calibration('flat', 'flat', { drop: ['ROTATOR'] }, ASIAIR_FRAMES.flat.replace('_4deg', '')), key: 'none' };
      expect(noAngle.cameraAngleDeg).toBeNull();
      expect(pickFlat(lightsAt(184), [noAngle], [], 1).pick?.candidate.key).toBe('none');
      // Lights with neither ROTATOR nor an angle in the name: as if the code had never read one.
      const angle = cameraAngleOf(headerOf('lightNone', { drop: ['ROTATOR'] }), ASIAIR_FRAMES.lightNone.replace('_6deg', ''));
      expect(angle).toBeNull();
      const unknown = { ...lightsAt(0), cameraAngleDeg: angle };
      const withoutAngle: CalCandidate = { ...flatAt(184) };
      delete withoutAngle.cameraAngleDeg;
      const withAngle = pickFlat(unknown, [flatAt(184)], [], 1);
      const before = pickFlat(unknown, [withoutAngle], [], 1);
      expect(withAngle.pick).not.toBeNull();
      expect({ ...withAngle.pick, candidate: withAngle.pick?.candidate.key }).toEqual({ ...before.pick, candidate: before.pick?.candidate.key });
      expect(withAngle.issues).toEqual(before.issues);
    });

    it('splits a night of lights by rotation, within the tolerance', () => {
      expect(angleGroups([184, 3, 185, null, 4, 2])).toEqual([184, 2, 184, null, 2, 2]);
      expect(angleGroups([359, 1])).toEqual([1, 1]);
      expect(angleGroups([null, null])).toEqual([null, null]);
    });
  });

  describe('offset', () => {
    const lights120 = (variant: Variant = {}) => ({ ...group('lightNone', '2026-09-23', variant), exposureSec: 120 });

    it('refuses darks and bias shot at another offset', () => {
      const dark30 = calibration('dark', 'dark', { set: { OFFSET: '30' } });
      const bias30 = calibration('bias', 'bias', { set: { OFFSET: '30' } });
      expect(dark30.offset).toBe(30);
      expect(pickDark(lights120(), [dark30])).toEqual({
        pick: null,
        issues: [{ code: 'no_dark', severity: 'error', nearest: { bundle: dark30.name, differs: [{ field: 'offset', light: 15, set: 30 }] } }],
      });
      expect(matchGroup(lights120(), [bias30], [], 1).bias).toBeNull();
      // The same offset matches.
      expect(pickDark(lights120(), [dark30, dark120]).pick?.candidate.key).toBe('dark');
      expect(matchGroup(lights120(), [bias30, bias], [], 1).bias?.candidate.key).toBe('bias');
    });

    it('never blocks a match when either side does not know it', () => {
      const darkUnknown = calibration('dark', 'dark', { drop: ['OFFSET'] });
      const biasUnknown = calibration('bias', 'bias', { drop: ['OFFSET'] });
      expect(darkUnknown.offset).toBeNull();
      expect(pickDark(lights120(), [darkUnknown]).pick).not.toBeNull();
      expect(matchGroup(lights120(), [biasUnknown], [], 1).bias).not.toBeNull();
      const lightsUnknown = lights120({ drop: ['OFFSET'] });
      expect(lightsUnknown.offset).toBeNull();
      expect(pickDark(lightsUnknown, [calibration('dark', 'dark', { set: { OFFSET: '30' } })]).pick).not.toBeNull();
      expect(matchGroup(lightsUnknown, [calibration('bias', 'bias', { set: { OFFSET: '30' } })], [], 1).bias).not.toBeNull();
    });
  });

  describe('optics', () => {
    const lights = (variant: Variant = {}) => group('lightNone', '2026-11-07', variant);

    it('keeps two telescopes on the same AM3N mount apart by focal length', () => {
      // A 250 mm refractor on the same mount: TELESCOP still says ZWO AM3N.
      const wideFlat = calibration('flat', 'flat', { set: { FOCALLEN: '250' } });
      expect(wideFlat.rig).toMatchObject({ mount: 'ZWO AM3N', focalLengthMm: 250 });
      expect(pickFlat(lights(), [wideFlat], [], 1)).toEqual({
        pick: null,
        issues: [{
          code: 'no_flat', severity: 'error', params: { filter: 'None' },
          nearest: { bundle: wideFlat.name, differs: [{ field: 'focalLength', light: 610, set: 250 }] },
        }],
      });
      expect(pickFlat(lights({ set: { FOCALLEN: '250' } }), [wideFlat, flat], [], 1).pick?.candidate.key).toBe('flat');
      // 609 mm flats for 610 mm lights: the same telescope, within 5 %.
      expect(pickFlat(lights(), [flat], [], 1).pick?.candidate.key).toBe('flat');
      expect(pickFlat(lights({ set: { FOCALLEN: '580' } }), [flat], [], 1).pick).not.toBeNull();
      expect(pickFlat(lights({ set: { FOCALLEN: '570' } }), [flat], [], 1).pick).toBeNull();
      // An unknown focal length never blocks.
      expect(pickFlat(lights({ drop: ['FOCALLEN'] }), [wideFlat], [], 1).pick).not.toBeNull();
    });

    it('reads TELESCOP as the telescope for other capture apps, and compares the focal length too', () => {
      // Not an ASIAIR: the names are compared, and the focal length when both headers have one (a reducer's flats
      // do not fit a night without it).
      const other = { drop: ['CREATOR'] };
      const named = (telescope: string, focal: string) =>
        calibration('flat', 'flat', { drop: ['CREATOR'], set: { TELESCOP: `'${telescope}'`, FOCALLEN: focal } });
      expect(pickFlat(lights(other), [named('ZWO AM3N', '610')], [], 1).pick).not.toBeNull();
      expect(pickFlat(lights(other), [named('Askar 91F', '609')], [], 1).pick).toBeNull();
      const reduced = pickFlat(lights(other), [named('ZWO AM3N', '458')], [], 1);
      expect(reduced.pick).toBeNull();
      expect(reduced.issues[0]?.nearest?.differs).toEqual([{ field: 'focalLength', light: 610, set: 458 }]);
    });
  });
});
