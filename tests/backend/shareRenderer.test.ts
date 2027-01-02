import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { beforeEach, describe, expect, it } from 'vitest';
import db from '../../server/lib/db';
import { getLibraryDir } from '../../server/lib/libraryPath';
import { ShareAlbumManifestSchema, ShareImageManifestSchema, type ShareAlbumManifest } from '../../server/lib/share/manifest';
import { shareImageManifest } from '../../server/lib/share/pageData';
import { CARD_HEIGHT, CARD_WIDTH, MAX_DISPLAY_BYTES, renderShareImage } from '../../server/lib/share/render';

const OBJECT = 'M42';
const objectDir = () => path.join(getLibraryDir(), OBJECT, 'processed');

function insertProcessed(id: string, filename: string, mimeType: string): void {
  const abs = path.join(objectDir(), filename);
  db.prepare(`INSERT INTO sessionProcessedImages
      (id, objectId, date, filename, originalName, title, notes, size, mimeType, uploadedAt, runId, source)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, 'user')`).run(
    id, OBJECT, '2026-12-01', filename, filename, 'Orion', '', fs.statSync(abs).size, mimeType, new Date().toISOString(),
  );
}

beforeEach(() => {
  db.prepare('DELETE FROM sessionProcessedImages WHERE objectId = ?').run(OBJECT);
  fs.rmSync(path.join(getLibraryDir(), OBJECT), { recursive: true, force: true });
  fs.mkdirSync(objectDir(), { recursive: true });
});

describe('renderShareImage', () => {
  it('re-encodes to bounded JPEGs without EXIF or an ICC profile', async () => {
    const source = path.join(objectDir(), 'stack.jpg');
    await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 10, g: 20, b: 30 } } })
      .withMetadata()
      .jpeg()
      .toFile(source);
    insertProcessed('p1', 'stack.jpg', 'image/jpeg');

    const out = await renderShareImage('p1');
    expect(out.display.length).toBeLessThanOrEqual(MAX_DISPLAY_BYTES);

    const display = await sharp(out.display).metadata();
    expect(display.width).toBeLessThanOrEqual(2048);
    expect(display.exif).toBeUndefined();
    expect(display.icc).toBeUndefined();

    const card = await sharp(out.card).metadata();
    expect(card.width).toBe(CARD_WIDTH);
    expect(card.height).toBe(CARD_HEIGHT);
  });

  it('refuses a missing record, a path-shaped id and a stored-only format', async () => {
    await expect(renderShareImage('missing')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(renderShareImage('..')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(renderShareImage('../x')).rejects.toMatchObject({ code: 'NOT_FOUND' });

    const source = path.join(objectDir(), 'stack.xisf');
    fs.writeFileSync(source, 'not an image');
    insertProcessed('p2', 'stack.xisf', 'application/octet-stream');
    await expect(renderShareImage('p2')).rejects.toMatchObject({ code: 'INVALID' });
  });

  it('renders a FITS processed image through the library preview, without metadata', async () => {
    const fixture = path.join(process.cwd(), 'tests', 'fixtures', 'frame-analysis', 'target-pointed-text.fits');
    fs.copyFileSync(fixture, path.join(objectDir(), 'stack.fits'));
    insertProcessed('p5', 'stack.fits', 'application/fits');

    const out = await renderShareImage('p5');
    expect(out.display.length).toBeGreaterThan(0);
    const display = await sharp(out.display).metadata();
    expect(display.exif).toBeUndefined();
    expect(display.icc).toBeUndefined();
  });

  it('adds the full-size picture only when asked', async () => {
    const source = path.join(objectDir(), 'stack.jpg');
    await sharp({ create: { width: 1000, height: 800, channels: 3, background: { r: 1, g: 2, b: 3 } } })
      .jpeg()
      .toFile(source);
    insertProcessed('p3', 'stack.jpg', 'image/jpeg');
    expect((await renderShareImage('p3')).full).toBeNull();
    expect((await renderShareImage('p3', { fullSize: true })).full).not.toBeNull();
  });
});

describe('shareImageManifest', () => {
  it('keeps only whitelisted fields and passes the strict schema', async () => {
    const source = path.join(objectDir(), 'stack.jpg');
    await sharp({ create: { width: 100, height: 100, channels: 3, background: { r: 1, g: 2, b: 3 } } })
      .jpeg()
      .toFile(source);
    insertProcessed('p4', 'stack.jpg', 'image/jpeg');
    const { picture } = await renderShareImage('p4');

    const dirty = { ...picture, filename: 'C:/secret/path.fit', siteName: 'Home', serial: 'SN-1' };
    const manifest = await shareImageManifest(dirty as typeof picture);
    expect(ShareImageManifestSchema.parse(manifest)).toEqual(manifest);
    const json = JSON.stringify(manifest);
    expect(json).not.toContain('secret');
    expect(json).not.toContain('Home');
    expect(json).not.toContain('SN-1');
  });

  it('passes the album schema with a cover in range', () => {
    const album: ShareAlbumManifest = {
      title: 'Winter',
      description: '',
      cover: 0,
      lifetimeDays: 30,
      lang: 'en',
      countViews: false,
      fullSize: false,
      images: [{
        title: 'Orion', designation: 'M42', objectType: 'emission nebula', capturedOn: '2026-12-01',
        integrationSeconds: 0, frameCount: 0, filter: null, rig: null, about: null,
      }],
    };
    expect(ShareAlbumManifestSchema.parse(album)).toEqual(album);
  });

  it('refuses an unknown manifest field', () => {
    expect(() => ShareAlbumManifestSchema.parse({
      title: 'x', description: '', cover: 0, lifetimeDays: 30, lang: 'en', countViews: false, fullSize: false,
      images: [{ title: 't', designation: 'd', objectType: 'o', capturedOn: '2026-12-01', integrationSeconds: 0, frameCount: 0, filter: null, rig: null, about: null }],
      siteName: 'Home',
    })).toThrow();
  });
});
