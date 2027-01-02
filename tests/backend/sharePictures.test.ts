import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { ShareAlbumManifestSchema } from '../../server/lib/share/manifest';
import { findSharePicture, objectSharePictures } from '../../server/lib/share/pictures';
import { albumTotalSeconds, shareImageManifest } from '../../server/lib/share/pageData';
import { renderShareImage } from '../../server/lib/share/render';

const OBJECT = 'M42';
const dir = (...parts: string[]) => path.join(getLibraryDir(), OBJECT, ...parts);

async function jpeg(abs: string, noisy = false): Promise<void> {
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const image = noisy
    ? sharp(Buffer.from(Array.from({ length: 2048 * 1536 * 3 }, () => Math.random() * 256)), { raw: { width: 2048, height: 1536, channels: 3 } })
    : sharp({ create: { width: 800, height: 600, channels: 3, background: { r: 10, g: 20, b: 30 } } });
  await image.jpeg({ quality: 95 }).toFile(abs);
}

beforeEach(() => {
  db.prepare('DELETE FROM sessionProcessedImages WHERE objectId = ?').run(OBJECT);
  fs.rmSync(dir(), { recursive: true, force: true });
});

describe('pictures of one object', () => {
  it('lists processed pictures, then the deepest telescope stack of each night, newest night first', async () => {
    await jpeg(dir('Stacked_10_M 42_10.0s_LP_20261201-220000.jpg'));
    await jpeg(dir('Stacked_90_M 42_10.0s_LP_20261201-230000.jpg'));
    await jpeg(dir('Stacked_40_M 42_10.0s_LP_20261203-220000.jpg'));
    await jpeg(dir('processed', 'final.jpg'));
    db.prepare(`INSERT INTO sessionProcessedImages
        (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
        VALUES ('p1', ?, NULL, 'final.jpg', 'final.jpg', 'Final', '', 1, 'image/jpeg', ?, NULL, 'user')`)
      .run(OBJECT, new Date().toISOString());

    const pictures = objectSharePictures(OBJECT);
    expect(pictures.map(p => [p.kind, p.date, p.filename])).toEqual([
      ['processed', null, 'final.jpg'],
      ['stacked', '2026-12-03', 'Stacked_40_M 42_10.0s_LP_20261203-220000.jpg'],
      ['stacked', '2026-12-01', 'Stacked_90_M 42_10.0s_LP_20261201-230000.jpg'],
    ]);
  });

  it('renders a telescope stack, and refuses an id the library does not list', async () => {
    await jpeg(dir('Stacked_40_M 42_10.0s_LP_20261203-220000.jpg'));
    const [stack] = objectSharePictures(OBJECT);
    expect(stack.id.length).toBeLessThanOrEqual(200);

    const out = await renderShareImage(stack.id);
    expect((await sharp(out.display).metadata()).exif).toBeUndefined();

    const entry = await shareImageManifest(out.picture);
    expect(entry).toMatchObject({ capturedOn: '2026-12-03', designation: 'M42' });
    expect(entry.title).toBe(entry.objectName);
    expect(JSON.stringify(entry)).not.toContain('Stacked_');

    for (const id of ['stack:0000000000000000:M42', 'stack:x:../..', 'stack::', `${stack.id}/..`]) {
      expect(findSharePicture(id)).toBeNull();
    }
  });

  it('steps the picture down to fit its share of the album', async () => {
    await jpeg(dir('Stacked_40_M 42_10.0s_LP_20261203-220000.jpg'), true);
    const [stack] = objectSharePictures(OBJECT);
    const out = await renderShareImage(stack.id, { budget: 800_000 });
    expect(out.display.length + out.thumb.length + out.card.length).toBeLessThanOrEqual(800_000);
  });

  it('does not count a night twice in the album total', () => {
    const night = { objectId: OBJECT, date: '2026-12-03' };
    expect(albumTotalSeconds([night, night], () => 600)).toBe(600);
    // A picture with no night stands for every night of its object.
    expect(albumTotalSeconds([night, { objectId: OBJECT, date: null }], p => (p.date ? 600 : 1000))).toBe(1000);
  });

  it('still accepts a manifest without the newer fields', () => {
    const image = { title: 't', designation: 'd', objectType: '', capturedOn: '2026-12-01', integrationSeconds: 0, frameCount: 0, filter: null, rig: null, about: null };
    const album = { title: 'a', description: '', cover: 0, lifetimeDays: 7, lang: 'en', countViews: false, fullSize: false, images: [image] };
    expect(ShareAlbumManifestSchema.safeParse(album).success).toBe(true);
  });
});
