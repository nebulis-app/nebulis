import fs from 'fs';
import path from 'path';
import { afterEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import sharp from '../../server/lib/sharp-optional';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { getById } from '../../server/lib/dsoCatalog';
import { configLongSideDeg, getAnnotations } from '../../server/lib/annotate/annotateService';
import { createProfile, deleteProfile, updateProfile } from '../../server/lib/telescopes';
import { addOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { approximateWcs } from '../../server/lib/annotate/wcs';

const REL = 'IC1805_mosaic/annotate-test/Stacked_mosaic_IC1805.jpg';

describe('getAnnotations', () => {
  afterEach(() => {
    db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(REL);
    db.prepare('DELETE FROM fileWcs WHERE relPath = ?').run(REL);
    fs.rmSync(path.join(getLibraryDir(), 'IC1805_mosaic', 'annotate-test'), { recursive: true, force: true });
  });

  it("marks a mosaic's target even though its object id carries the _mosaic suffix", async () => {
    const abs = path.join(getLibraryDir(), REL);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    await sharp({ create: { width: 1200, height: 800, channels: 3, background: '#000' } }).jpeg().toFile(abs);
    db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt) VALUES (?, ?, ?, ?, 'stacked', ?)`,
    ).run('IC1805_mosaic', REL, path.basename(REL), path.basename(REL), '2026-10-01T00:00:00Z');
    const ic1805 = getById('IC1805')!;
    const wcs = approximateWcs({ raDeg: ic1805.ra * 15, decDeg: ic1805.dec, width: 1200, height: 800, longSideDeg: 3 });
    db.prepare(`INSERT INTO fileWcs (relPath, mtimeMs, source, wcsJson, solvedAt) VALUES (?, ?, 'astap', ?, 'x')`)
      .run(REL, fs.statSync(abs).mtimeMs, JSON.stringify(wcs));

    const result = await getAnnotations(REL);
    expect(result.quality).toBe('solved');
    expect(result.annotations.find(a => a.isTarget)?.id).toBe('IC1805');
  });
});

// A processed image (uploaded to `<folder>/processed/`) has no libraryFiles row and, as a JPEG, no optics of its own.
// Its object comes from its folder and its scale from the telescope's optical configuration: without that scale
// ASTAP searched every size and missed a CDK24 field (0.53°) it solves at once when told the size.
describe('a processed image without a FITS twin', () => {
  const FOLDER = 'M20';
  const PROC = `${FOLDER}/processed/annotate-fov-test.jpg`;
  let profileId: string | null = null;

  afterEach(() => {
    fs.rmSync(path.join(getLibraryDir(), PROC), { force: true });
    db.prepare('DELETE FROM libraryObjects WHERE objectId = ?').run(FOLDER);
    db.prepare('DELETE FROM librarySessions WHERE objectId = ?').run(FOLDER);
    db.prepare('DELETE FROM sessionProcessedImages WHERE objectId = ?').run(FOLDER);
    if (profileId) deleteProfile(profileId);
    profileId = null;
  });

  async function setUp(configs: { name: string; focalLengthMm: number; sensorWidthMm: number; sensorHeightMm: number }[]) {
    const profile = createProfile({ name: 'Remote CDK24', model: 'Other', kind: 'other' });
    profileId = profile.id;
    const added = configs.map(c => addOpticalConfig(profile.id, c));
    db.prepare('INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport, primaryTelescopeId) VALUES (?, ?, 0, ?, ?)')
      .run(FOLDER, FOLDER, 'x', profile.id);
    const abs = path.join(getLibraryDir(), PROC);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    await sharp({ create: { width: 1000, height: 1000, channels: 3, background: '#000' } }).jpeg().toFile(abs);
    return { profile, added };
  }

  it("places it from its folder's object and its telescope's optics", async () => {
    await setUp([{ name: 'CDK24 f/6.5', focalLengthMm: 3962, sensorWidthMm: 36.7, sensorHeightMm: 36.7 }]);
    const result = await getAnnotations(PROC);
    expect(result.quality).toBe('approximate');
    expect(result.annotations.find(a => a.isTarget)?.id).toBe('M20');
    // 0.53° over 1000 px, about 1.9"/px.
    expect(result.pixelScaleArcsec).toBeCloseTo((0.5307 * 3600) / 1000, 1);
  });

  it('uses the active configuration, and none when several exist and none is active', async () => {
    const { profile, added } = await setUp([
      { name: 'Reducer', focalLengthMm: 400, sensorWidthMm: 23.5, sensorHeightMm: 15.7 },
      { name: 'Native', focalLengthMm: 800, sensorWidthMm: 23.5, sensorHeightMm: 15.7 },
    ]);
    expect(configLongSideDeg(profile.id)).toBeUndefined();
    updateProfile(profile.id, { activeOpticalConfigId: added[1].id });
    expect(configLongSideDeg(profile.id)).toBeCloseTo(1.683, 2);
  });

  // Elendil-like rig: native 610 mm and a 0.75x reducer, the reducer active today.
  const RIG = [
    { name: 'Native', focalLengthMm: 610, sensorWidthMm: 11.2, sensorHeightMm: 6.3 },
    { name: 'Reducer', focalLengthMm: 457, sensorWidthMm: 11.2, sensorHeightMm: 6.3 },
  ];
  const NATIVE_DEG = (2 * Math.atan(11.2 / 1220) * 180) / Math.PI;
  const REDUCER_DEG = (2 * Math.atan(11.2 / 914) * 180) / Math.PI;
  const addNight = (date: string, telescopeId: string, focal: number) =>
    db.prepare('INSERT INTO librarySessions (objectId, date, telescopeId, fileFocalMm, focalResolved) VALUES (?, ?, ?, ?, 1)')
      .run(FOLDER, date, telescopeId, focal);

  it("follows the focal length the object's nights recorded, not today's active configuration", async () => {
    const { profile, added } = await setUp(RIG);
    updateProfile(profile.id, { activeOpticalConfigId: added[1].id });
    addNight('2026-09-11', profile.id, 610);
    addNight('2026-09-13', profile.id, 611);
    expect(configLongSideDeg(profile.id, FOLDER)).toBeCloseTo(NATIVE_DEG, 3);
    const result = await getAnnotations(PROC);
    expect(result.pixelScaleArcsec).toBeCloseTo((NATIVE_DEG * 3600) / 1000, 0);
  });

  it('leaves the scale unknown when the nights went through different configurations, unless the image is dated', async () => {
    const { profile, added } = await setUp(RIG);
    updateProfile(profile.id, { activeOpticalConfigId: added[0].id });
    addNight('2026-09-11', profile.id, 610);
    addNight('2026-10-02', profile.id, 457);
    expect(configLongSideDeg(profile.id, FOLDER)).toBeUndefined();
    db.prepare(`INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, size, mimeType, uploadedAt, source)
      VALUES ('proc_fov_test', ?, '2026-10-02', ?, ?, 1, 'image/jpeg', 'x', 'user')`).run(FOLDER, path.basename(PROC), path.basename(PROC));
    expect(configLongSideDeg(profile.id, FOLDER, path.basename(PROC))).toBeCloseTo(REDUCER_DEG, 3);
  });
});
