import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

// Same isolation recipe as galleryImageAuto.test.ts: a dot-free temp DATA_DIR
// set before any server module loads.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-gallery-deleted-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { addProcessedImage } from '../../server/lib/library/processed';

/**
 * An object's picture whose file is gone must not stay the object's picture.
 *
 * The page loads the stored path as-is, so a dead one 404s. Before, nothing
 * cleared it: deleting the picture left the setting behind, and the read
 * returned it unchanged, so the page's one retry got the same dead path back
 * and spun forever with no "Change image" button (support, Dec 2026).
 */

const OBJECT_ID = 'M16';
const CROP = JSON.stringify({ x: 0.5, y: 0.5, zoom: 2 });

let server: http.Server;
let baseUrl: string;

interface GalleryRow {
  galleryImage: string | null;
  galleryImageUserSet: number;
  galleryCrop: string | null;
}

function row(): GalleryRow {
  return db.prepare('SELECT galleryImage, galleryImageUserSet, galleryCrop FROM libraryObjects WHERE objectId = ?')
    .get(OBJECT_ID) as GalleryRow;
}

function seedRow(image: string | null, userSet: 0 | 1, crop: string | null) {
  db.prepare('UPDATE libraryObjects SET galleryImage = ?, galleryImageUserSet = ?, galleryCrop = ? WHERE objectId = ?')
    .run(image, userSet, crop, OBJECT_ID);
}

/** A real processed JPEG on disk with its record, as an upload leaves it. */
async function addProcessed(name: string) {
  const tmp = path.join(TEST_DATA_DIR, `upload-${name}`);
  await sharp({ create: { width: 64, height: 64, channels: 3, background: '#335577' } }).jpeg().toFile(tmp);
  return addProcessedImage(OBJECT_ID, null, tmp, name, 'image/jpeg', '', '', null);
}

async function getGallery() {
  const res = await fetch(`${baseUrl}/objects/${OBJECT_ID}/gallery-image`);
  return (await res.json()) as { ok: boolean; data: { galleryImage: string | null } };
}

beforeAll(async () => {
  fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true });
  db.prepare('INSERT OR IGNORE INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 1, ?)')
    .run(OBJECT_ID, OBJECT_ID, new Date().toISOString());

  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => {
    req.id = 'test';
    req.userId = 'u';
    req.username = 'tester';
    req.userRole = 'admin';
    next();
  });
  app.use('/', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

beforeEach(() => seedRow(null, 0, null));

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

describe('deleting the object\'s picture', () => {
  it('a deleted processed image stops being the picture, crop and all', async () => {
    const rec = await addProcessed('eagle.jpeg');
    seedRow(rec.path, 1, CROP);

    const res = await fetch(`${baseUrl}/objects/${OBJECT_ID}/processed-images/${rec.id}`, { method: 'DELETE' });
    expect(res.status).toBe(200);

    expect(row()).toEqual({ galleryImage: null, galleryImageUserSet: 0, galleryCrop: null });
  });

  it('deleting a different processed image leaves the picture alone', async () => {
    const kept = await addProcessed('kept.jpeg');
    const other = await addProcessed('other.jpeg');
    seedRow(kept.path, 1, CROP);

    await fetch(`${baseUrl}/objects/${OBJECT_ID}/processed-images/${other.id}`, { method: 'DELETE' });

    expect(row()).toEqual({ galleryImage: kept.path, galleryImageUserSet: 1, galleryCrop: CROP });
  });

  it('a library file deleted through DELETE /file stops being the picture', async () => {
    const rel = `${OBJECT_ID}/stack.jpg`;
    await sharp({ create: { width: 64, height: 64, channels: 3, background: '#553311' } }).jpeg().toFile(path.join(LIBRARY_DIR, rel));
    seedRow(rel, 1, CROP);

    const res = await fetch(`${baseUrl}/file?path=${encodeURIComponent(rel)}`, { method: 'DELETE' });
    expect(res.status).toBe(200);

    expect(row()).toEqual({ galleryImage: null, galleryImageUserSet: 0, galleryCrop: null });
  });
});

describe('reading a picture whose file is gone', () => {
  it('clears a chosen picture missing from the library, so the page can fall back', async () => {
    const dead = `${OBJECT_ID}/processed/gone.jpeg`;
    seedRow(dead, 1, CROP);

    const body = await getGallery();

    expect(body.ok).toBe(true);
    expect(body.data.galleryImage).not.toBe(dead);
    expect(row().galleryImage).not.toBe(dead);
    expect(row().galleryImageUserSet).toBe(0);
    expect(row().galleryCrop).toBeNull();
  });

  it('keeps a chosen picture that is still there', async () => {
    const rec = await addProcessed('still-here.jpeg');
    seedRow(rec.path, 1, CROP);

    const body = await getGallery();

    expect(body.data.galleryImage).toBe(rec.path);
    expect(row()).toEqual({ galleryImage: rec.path, galleryImageUserSet: 1, galleryCrop: CROP });
  });

  it('keeps a linked-folder picture it cannot find, since the folder may only be offline', async () => {
    const linked = '@src/nas/M16/eagle.jpg';
    seedRow(linked, 1, CROP);

    const body = await getGallery();

    expect(body.data.galleryImage).toBe(linked);
    expect(row()).toEqual({ galleryImage: linked, galleryImageUserSet: 1, galleryCrop: CROP });
  });

  it('keeps a catalog picture choice, which is not a file path', async () => {
    seedRow('catalog-source:dss2', 1, null);

    const body = await getGallery();

    expect(body.data.galleryImage).toBe('catalog-source:dss2');
    expect(row().galleryImageUserSet).toBe(1);
  });
});
