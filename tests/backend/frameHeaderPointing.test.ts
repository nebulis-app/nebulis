import { afterEach, describe, it, expect } from 'vitest';
import db from '../../server/lib/db';
import { createProfile, deleteProfile } from '../../server/lib/telescopes';
import { addOpticalConfig, updateOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { setSessionOpticalConfig } from '../../server/lib/library/sessionOptics';
import { getLibraryFileRow, sessionDateForRow } from '../../server/lib/library/libraryFiles';
import { opticsForFile } from '../../server/lib/frameAnalysis/service';
import { headerPointing } from '../../server/lib/fitsWcs';
import { measureFrame } from '../../server/lib/frameAnalysis/measure';
import type { TargetSpec } from '../../server/lib/frameAnalysis/field';

/**
 * Telescope.live frames (ACP) write their pointing as sexagesimal strings, `RA = '00 42 44.33'`, and some leave RA,
 * DEC and FOCALLEN out, keeping only OBJCTRA/OBJCTDEC. These headers are copied from real M31 frames.
 */
const M31 = { ra: (0 + 42 / 60 + 44.33 / 3600) * 15, dec: 41 + 16 / 60 + 7.7 / 3600 };

describe('headerPointing', () => {
  it('reads numbers as degrees, as ASIAIR and NINA write them', () => {
    expect(headerPointing({ RA: 303.275, DEC: 38.43 })).toEqual({ ra: 303.275, dec: 38.43 });
  });

  it("reads Telescope.live's sexagesimal RA and DEC strings", () => {
    const p = headerPointing({ RA: '00 42 44.33', DEC: '+41 16 07.7' })!;
    expect(p.ra).toBeCloseTo(M31.ra, 5);
    expect(p.dec).toBeCloseTo(M31.dec, 5);
  });

  it('falls back to OBJCTRA/OBJCTDEC, which are hours, sexagesimal or decimal', () => {
    const p = headerPointing({ OBJCTRA: '0 42 44.33', OBJCTDEC: '41 16 07.68' })!;
    expect(p.ra).toBeCloseTo(M31.ra, 5);
    expect(p.dec).toBeCloseTo(41.26880, 4);
    expect(headerPointing({ OBJCTRA: '18.5', OBJCTDEC: '-20' })).toEqual({ ra: 277.5, dec: -20 });
  });

  it('reads a decimal RA string as degrees, and gives nothing it cannot read', () => {
    expect(headerPointing({ RA: '10.6847', DEC: '41.2688' })).toEqual({ ra: 10.6847, dec: 41.2688 });
    expect(headerPointing({ RA: 'unknown', DEC: '+41 16 07.7' })).toBeNull();
    expect(headerPointing({ RA: 400, DEC: 10 })).toBeNull();
    expect(headerPointing({})).toBeNull();
  });
});

const W = 400, H = 400;
const TARGET: TargetSpec = { ra: M31.ra, dec: M31.dec, radiusArcmin: 1.5 };

function card(key: string, value: string | number): string {
  const v = typeof value === 'number' ? String(value).padStart(20) : `'${value.padEnd(8)}'`;
  return `${key.padEnd(8)}= ${v}`.padEnd(80);
}

/** A field with a diffuse glow at the centre, where a frame pointed at the object puts it. No plate solution. */
function frame(header: Record<string, string | number>): Buffer {
  let s = 7;
  const random = () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 2 ** 32; };
  const cards = [
    `SIMPLE  = ${'T'.padStart(20)}`.padEnd(80), card('BITPIX', 16), card('NAXIS', 2), card('NAXIS1', W), card('NAXIS2', H),
    card('BZERO', 32768), card('EXPTIME', 300), card('INSTRUME', 'FLI PL16803'), card('DATE-OBS', '2021-07-08T01:05:33.98'),
    ...Object.entries(header).map(([k, v]) => card(k, v)),
    'END'.padEnd(80),
  ];
  let text = cards.join('');
  text = text.padEnd(Math.ceil(text.length / 2880) * 2880, ' ');
  const data = Buffer.alloc(Math.ceil((W * H * 2) / 2880) * 2880);
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      let v = 1000 + (random() - 0.5) * 40;
      const r = Math.hypot(x - W / 2, y - H / 2);
      if (r < 120) v += 150 * Math.exp(-((r / 70) ** 2));
      if (x % 53 === 11 && y % 47 === 13) v += 3000;
      data.writeInt16BE(Math.round(v) - 32768, (y * W + x) * 2);
    }
  }
  return Buffer.concat([Buffer.from(text, 'latin1'), data]);
}

describe('measureFrame on headers without a plate solution', () => {
  it('finds the object in a frame whose pointing is a sexagesimal string', () => {
    const m = measureFrame(frame({ RA: '00 42 44.33', DEC: '+41 16 07.7', FOCALLEN: 5600, XPIXSZ: 18, XBINNING: 2 }), TARGET);
    expect(m.ra).toBeCloseTo(M31.ra, 4);
    expect(m.dec).toBeCloseTo(M31.dec, 4);
    expect(m.target).not.toBeNull();
    expect(m.target!.x).toBe(W / 2);
    expect(m.target!.signal).toBeGreaterThan(0);
  });

  it("takes the scale from the telescope's configuration when FOCALLEN is missing", () => {
    const header = { OBJCTRA: '0 42 44.33', OBJCTDEC: '41 16 07.68', XPIXSZ: 18, XBINNING: 2 };
    // The header alone has a pointing but no scale: the object cannot be placed.
    expect(measureFrame(frame(header), TARGET).target).toBeNull();
    const m = measureFrame(frame(header), TARGET, null, { focalMm: 5600, pixelUm: 9 });
    expect(m.rig.scale).toBeCloseTo((206.265 * 18) / 5600, 3);
    expect(m.rig.focal).toBeNull();
    expect(m.target).not.toBeNull();
  });

  it("uses the configuration's unbinned pixel times the camera's binning when XPIXSZ is missing too", () => {
    const m = measureFrame(frame({ OBJCTRA: '0 42 44.33', OBJCTDEC: '41 16 07.68', XBINNING: 2 }), TARGET, null, { focalMm: 5600, pixelUm: 9 });
    expect(m.rig.scale).toBeCloseTo((206.265 * 18) / 5600, 3);
  });

  it("keeps the header's own focal length over the configuration's", () => {
    const m = measureFrame(frame({ RA: '00 42 44.33', DEC: '+41 16 07.7', FOCALLEN: 4300, XPIXSZ: 18 }), TARGET, null, { focalMm: 5600, pixelUm: 9 });
    expect(m.rig.focal).toBe(4300);
    expect(m.rig.scale).toBeCloseTo((206.265 * 18) / 4300, 3);
  });
});

describe('opticsForFile', () => {
  const OBJ = 'M31-optics-test';
  const REL = `${OBJ}/2021-07-07/Light_M31_300.0s_Bin2_Blue_TL231979_20210708-010533_-25.0C_0166.fits`;
  let profileId: string | null = null;

  afterEach(() => {
    db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(OBJ);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(OBJ);
    db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(OBJ);
    if (profileId) deleteProfile(profileId);
    profileId = null;
  });

  it("gives the optics of the configuration the frame's night was shot through", () => {
    const profile = createProfile({ name: 'Remote SPA-2', model: 'Other', kind: 'other' });
    profileId = profile.id;
    addOpticalConfig(profile.id, { name: 'SPA-2 f/8', focalLengthMm: 5600, sensorWidthMm: 36.8, sensorHeightMm: 36.8, pixelSizeUm: 9 });
    const reduced = addOpticalConfig(profile.id, { name: 'SPA-2 reduced', focalLengthMm: 4300, sensorWidthMm: 36.8, sensorHeightMm: 36.8, pixelSizeUm: 9 });
    db.prepare('INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 1, ?)').run(OBJ, OBJ, 'x');
    db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, telescopeId, importedAt)
      VALUES (?, ?, ?, ?, 'sub', '2021-07-08', '010533', ?, 'x')`).run(OBJ, REL, REL.split('/').pop(), REL.split('/').pop(), profile.id);
    const date = sessionDateForRow(getLibraryFileRow(REL)!)!;
    // The user chose the reducer for that night.
    db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, opticalConfigId, focalResolved) VALUES (?, ?, ?, ?, 1)')
      .run(OBJ, date, profile.id, reduced.id);
    expect(opticsForFile(REL)).toEqual({ focalMm: 4300, pixelUm: 9 });
  });

  /** A remote observatory telescope with its configuration, and one of its frames in the library. */
  function setup(name: string, focal: number, pixel: number) {
    const profile = createProfile({ name, model: 'Other', kind: 'other' });
    const config = addOpticalConfig(profile.id, { name: `${name} native`, focalLengthMm: focal, sensorWidthMm: 36, sensorHeightMm: 36, pixelSizeUm: pixel });
    return { profile, config };
  }
  function addFile(rel: string, telescopeId: string, time: string) {
    db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, telescopeId, importedAt)
      VALUES (?, ?, ?, ?, 'sub', '2021-07-08', ?, ?, 'x')`).run(OBJ, rel, rel.split('/').pop(), rel.split('/').pop(), time, telescopeId);
  }
  const storeMetrics = (rel: string, focal: number | null) => db.prepare(
    'INSERT OR REPLACE INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 1, 1, 10, ?, ?)',
  ).run(rel, JSON.stringify({ rig: { camera: 'FLI', focal, scale: 1 } }), 'x');
  const stored = () => (db.prepare('SELECT relPath FROM frameMetrics WHERE relPath LIKE ? ORDER BY relPath').all(`${OBJ}/%`) as { relPath: string }[])
    .map(r => r.relPath);

  it("gives each frame its own telescope's optics on a night two telescopes shared", () => {
    const main = setup('SPA-2', 5600, 9);
    const other = setup('CHI-1', 700, 3.76);
    db.prepare('INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 3, ?)').run(OBJ, OBJ, 'x');
    addFile(`${OBJ}/a.fits`, main.profile.id, '010000');
    addFile(`${OBJ}/b.fits`, main.profile.id, '020000');
    addFile(`${OBJ}/c.fits`, other.profile.id, '030000');
    try {
      expect(opticsForFile(`${OBJ}/a.fits`)).toEqual({ focalMm: 5600, pixelUm: 9 });
      expect(opticsForFile(`${OBJ}/c.fits`)).toEqual({ focalMm: 700, pixelUm: 3.76 });
    } finally {
      db.prepare('DELETE FROM libraryFiles WHERE objectId = ?').run(OBJ);
      deleteProfile(main.profile.id);
      deleteProfile(other.profile.id);
    }
  });

  it('drops measurements that took their scale from a configuration when that configuration changes', () => {
    const { profile, config } = setup('SPA-3', 5600, 9);
    profileId = profile.id;
    const other = addOpticalConfig(profile.id, { name: 'reduced', focalLengthMm: 4300, sensorWidthMm: 36, sensorHeightMm: 36, pixelSizeUm: 9 });
    db.prepare('INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 2, ?)').run(OBJ, OBJ, 'x');
    addFile(`${OBJ}/no-focal.fits`, profile.id, '010000');
    addFile(`${OBJ}/own-focal.fits`, profile.id, '020000');
    const date = sessionDateForRow(getLibraryFileRow(`${OBJ}/no-focal.fits`)!)!;
    db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, focalResolved) VALUES (?, ?, ?, 1)').run(OBJ, date, profile.id);
    const measured = () => { storeMetrics(`${OBJ}/no-focal.fits`, null); storeMetrics(`${OBJ}/own-focal.fits`, 5600); };
    try {
      // The user picks another configuration for the night: only the frame whose header gave no focal length is stale.
      measured();
      expect(setSessionOpticalConfig(OBJ, date, other.id)).toBe(true);
      expect(stored()).toEqual([`${OBJ}/own-focal.fits`]);
      // The configuration's own figures are corrected.
      measured();
      updateOpticalConfig(config.id, { focalLengthMm: 5500 });
      expect(stored()).toEqual([`${OBJ}/own-focal.fits`]);
      // A rename changes no scale.
      measured();
      updateOpticalConfig(config.id, { name: 'renamed' });
      expect(stored()).toHaveLength(2);
    } finally {
      db.prepare('DELETE FROM frameMetrics WHERE relPath LIKE ?').run(`${OBJ}/%`);
    }
  });

  it('gives nothing for a file Nebulis does not know', () => {
    expect(opticsForFile('nowhere/frame.fits')).toBeNull();
  });
});
