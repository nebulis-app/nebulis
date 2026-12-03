import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import express from 'express';
import request from 'supertest';
import sharp from 'sharp';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads (paths.ts captures them at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-shares-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { addProcessedImage } from '../../server/lib/library/processed';
import { stmts } from '../../server/lib/library/objects';
import { createProfile } from '../../server/lib/telescopes';
import { createGear, deleteGear } from '../../server/lib/gear';
import { addOpticalConfig, deleteOpticalConfig } from '../../server/lib/telescopeOpticalConfigs';
import { createShare, hashShareToken, resolveShareToken, revokeShare } from '../../server/lib/share/shares';
import { formatDec, formatRa, renderSharePage } from '../../server/lib/share/sharePage';
import { sharesRouter } from '../../server/routes/shares';
import { sharePublicRouter } from '../../server/routes/sharePublic';
import { routeApp } from './helpers/routeApp';
import { createAlbum } from '../../server/lib/share/albums';

/** One image is shared as an album of one. */
const albumOf = (imageId: string) => createAlbum({ title: 'One image', imageIds: [imageId] }).id;

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

// Private details a share must never show: a site position, a file name and path, a telescope's address.
const SECRET_LAT = 43.6177213;
const SECRET_LON = 1.4412895;
const SECRET_NAME = 'Jeanne-backyard-IMG_20261202-private.jpg';
const SECRET_HOST = '192.0.2.77';

let seeded: Promise<{ imageId: string; profileId: string }> | null = null;
/** The library every test shares, made once. */
function seed(): Promise<{ imageId: string; profileId: string }> {
  seeded ??= seedOnce();
  return seeded;
}

async function seedOnce(): Promise<{ imageId: string; profileId: string }> {
  stmts.upsertObject.run('M31', 'M31', 0, new Date().toISOString(), 0, null,
    'M31', 'Andromeda Galaxy', 'Spiral Galaxy', 'Andromeda', 'The Andromeda Galaxy is the nearest major galaxy to the Milky Way.', 3.4,
    '00h 42m 44.3s', '+41° 16′ 09″', 2_537_000);
  fs.mkdirSync(path.join(LIBRARY_DIR, 'M31'), { recursive: true });
  const profile = createProfile({ name: 'Elendil', kind: 'asiair', hostname: SECRET_HOST, connectionType: 'smb' });
  db.prepare(`INSERT INTO librarySessions (objectId, date, telescopeId, temperature, cloudCover, humidity, weatherLat, weatherLon)
              VALUES ('M31', '2026-12-02', ?, 3.5, 12, 70, ?, ?)`).run(profile.id, SECRET_LAT, SECRET_LON);

  // A processed JPEG carrying the kind of metadata a phone or an editor leaves: a description naming the file.
  const src = path.join(os.tmpdir(), `share-src-${Date.now()}.jpg`);
  await sharp({ create: { width: 3000, height: 2000, channels: 3, background: { r: 20, g: 30, b: 60 } } })
    .jpeg()
    .withMetadata({ exif: { IFD0: { ImageDescription: `${SECRET_NAME} ${SECRET_LAT} ${SECRET_LON}` } } })
    .toFile(src);
  const record = addProcessedImage('M31', '2026-12-02', src, SECRET_NAME, 'image/jpeg', 'Andromeda in LRGB', 'Stacked in Siril.');

  // A plate solution of the processed image: centred on M31, 1.5″/px, north up.
  const scale = 1.5 / 3600;
  db.prepare('INSERT INTO fileWcs (relPath, mtimeMs, source, wcsJson, solvedAt) VALUES (?, 0, ?, ?, ?)').run(
    record.path, 'astap',
    JSON.stringify({ crval1: 10.684708, crval2: 41.26875, crpix1: 1500.5, crpix2: 1000.5, cd: { cd11: -scale, cd12: 0, cd21: 0, cd22: scale }, width: 3000, height: 2000 }),
    new Date().toISOString(),
  );
  return { imageId: record.id, profileId: profile.id };
}

function publicApp() {
  const app = express();
  app.use('/s', sharePublicRouter);
  return app;
}

describe('share links', () => {
  it('creates, shows, exports and revokes a share without leaking anything private', async () => {
    const { imageId } = await seed();
    const admin = routeApp(sharesRouter, '/shares');

    const created = await request(admin).post('/shares').send({
      albumId: albumOf(imageId), blocks: ['acquisition', 'gear', 'about', 'sky', 'processing'], imageSize: 'screen', note: 'First light with the new rig.',
    });
    expect(created.status).toBe(201);
    const share = created.body.data as { id: string; path: string; status: string };
    expect(share.status).toBe('active');
    expect(share.path).toMatch(/^\/s\/[A-Za-z0-9_-]{43}$/);
    const token = share.path.slice(3);

    // The raw token is never stored, only its hash and a sealed copy.
    const row = db.prepare<[string], { tokenHash: string; tokenSealed: string }>('SELECT tokenHash, tokenSealed FROM shares WHERE id = ?').get(share.id);
    expect(row?.tokenHash).toBe(hashShareToken(token));
    expect(row?.tokenSealed).not.toContain(token);

    const page = await request(publicApp()).get(share.path);
    expect(page.status).toBe(200);
    expect(page.headers['x-robots-tag']).toContain('noindex');
    expect(page.headers['content-security-policy']).toContain("default-src 'none'");
    expect(page.headers['cache-control']).toBe('no-store');
    const html = page.text;
    expect(html).toContain('Andromeda in LRGB');
    expect(html).toContain('Spiral Galaxy · Andromeda');
    expect(html).toContain('First light with the new rig.');
    expect(html).toContain('Elendil');
    expect(html).toContain(formatRa(10.684708));
    expect(html).toContain(formatDec(41.26875));
    expect(html).toContain('1.50″/px');
    expect(html).toContain('Stacked in Siril.');
    // About the object: what it is and where it lies.
    expect(html).toContain('The Andromeda Galaxy is the nearest major galaxy to the Milky Way.');
    expect(html).toContain('Beyond the Milky Way, in the Local Group of galaxies.');
    expect(html).toContain('2.54 million light-years');
    expect(html).toContain('about 2.54 million years ago');
    expect(html).toContain('l 121.2° · b −21.6°'.replace('−', '-'));
    expect(html).not.toContain('Conditions');

    // A French visitor gets the page in French.
    const fr = await request(publicApp()).get(share.path).set('Accept-Language', 'fr-FR,fr;q=0.9,en;q=0.5');
    expect(fr.headers.vary).toContain('Accept-Language');
    expect(fr.text).toContain('<html lang="fr">');
    expect(fr.text).toContain('Hors de la Voie lactée, dans le Groupe local de galaxies.');
    expect(fr.text).toContain('2,54 millions d&#39;années-lumière');
    expect(fr.text).toContain('Description en anglais.');
    // A visitor can pick another language than the browser's; the menu offers all five.
    const es = await request(publicApp()).get(`${share.path}?lang=es`).set('Accept-Language', 'fr-FR');
    expect(es.text).toContain('<html lang="es">');
    expect(es.text).toContain('href="?lang=fr"');
    expect(es.text).toContain('<a href="?lang=es" lang="es" aria-current="true">Español</a>');
    expect((await request(publicApp()).get(`${share.path}?lang=xx`).set('Accept-Language', 'de')).text).toContain('<html lang="de">');
    expect(html).not.toContain('<script');
    for (const secret of [SECRET_NAME, 'IMG_20261202', SECRET_HOST, String(SECRET_LAT), String(SECRET_LON), '43.61', 'processed/']) {
      expect(html, secret).not.toContain(secret);
    }

    // The picture is a re-encode: no metadata block survives, and the screen size is capped.
    const image = await request(publicApp()).get(`${share.path}/i/1/image.jpg`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(image.status).toBe(200);
    const meta = await sharp(image.body as Buffer).metadata();
    expect(meta.exif).toBeUndefined();
    expect(Math.max(meta.width ?? 0, meta.height ?? 0)).toBe(2048);
    expect((image.body as Buffer).includes(Buffer.from('backyard'))).toBe(false);

    // The static export carries the same page and its picture, with relative links.
    const zip = await request(admin).get(`/shares/${share.id}/export?lang=de`).buffer(true).parse((res, cb) => {
      const chunks: Buffer[] = [];
      res.on('data', (c: Buffer) => chunks.push(c));
      res.on('end', () => cb(null, Buffer.concat(chunks)));
    });
    expect(zip.status).toBe(200);
    const bytes = zip.body as Buffer;
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
    expect(bytes.includes(Buffer.from('index.html'))).toBe(true);
    expect(bytes.includes(Buffer.from('images/1.jpg'))).toBe(true);
    expect(bytes.includes(Buffer.from('fonts/inter-latin-400-normal.woff2'))).toBe(true);
    expect(bytes.includes(Buffer.from('index.html'))).toBe(true);

    // The app's fonts, by name from a fixed list only.
    const font = await request(publicApp()).get('/s/_fonts/inter-latin-400-normal.woff2');
    expect(font.status).toBe(200);
    expect(font.headers['content-type']).toContain('font/woff2');
    expect((await request(publicApp()).get('/s/_fonts/..%2F..%2Fpackage.woff2')).status).toBe(404);
    expect((await request(publicApp()).get('/s/_fonts/inter-latin-300-normal.woff2')).status).toBe(404);
    expect(html).toContain('_fonts/inter-latin-400-normal.woff2');

    // Revoked: every route answers 404, the same as an unknown link.
    const revoked = await request(admin).post(`/shares/${share.id}/revoke`);
    expect(revoked.body.data.status).toBe('revoked');
    expect((await request(publicApp()).get(share.path)).status).toBe(404);
    expect((await request(publicApp()).get(`${share.path}/i/1/image.jpg`)).status).toBe(404);
  });

  it('shows the title chosen for the page, else the image title', async () => {
    const { imageId } = await seed();
    const admin = routeApp(sharesRouter, '/shares');
    const named = await request(admin).post('/shares').send({ albumId: albumOf(imageId), blocks: [], imageSize: 'screen', title: '  Andromeda  ' });
    expect(named.status).toBe(201);
    expect(named.body.data.title).toBe('Andromeda');
    expect(named.body.data.displayTitle).toBe('Andromeda');
    expect(named.body.data.imageCount).toBe(1);
    const page = (await request(publicApp()).get(named.body.data.path)).text;
    expect(page).toContain('<h1>Andromeda</h1>');
    expect(page).not.toContain('Andromeda in LRGB');

    const plain = await request(admin).post('/shares').send({ albumId: albumOf(imageId), blocks: [], imageSize: 'screen' });
    expect(plain.body.data.title).toBe('');
    expect((await request(publicApp()).get(plain.body.data.path)).text).toContain('<h1>Andromeda in LRGB</h1>');

  });

  it('names the rig by the gear attached to the telescope, and the reducer of the night configuration', async () => {
    const { imageId, profileId } = await seed();
    const attached = [
      createGear({ kind: 'ota', name: '91 FRA', brand: 'Askar', telescopeId: profileId }),
      createGear({ kind: 'camera', name: 'ASI585MC Air Duo', brand: 'ZWO', telescopeId: profileId }),
      createGear({ kind: 'filterWheel', name: 'EFW', brand: 'ZWO', telescopeId: profileId }),
      createGear({ kind: 'rotator', name: 'CAA', brand: 'ZWO', telescopeId: profileId }),
      createGear({ kind: 'mount', name: 'AM5', brand: 'ZWO', telescopeId: profileId }),
    ];
    const reducer = createGear({ kind: 'reducer', name: '0.8x', brand: 'Askar' });
    const config = addOpticalConfig(profileId, { name: 'Reduced', focalLengthMm: 487, sensorWidthMm: 11.2, sensorHeightMm: 6.3, reducerGearId: reducer.id });
    const admin = routeApp(sharesRouter, '/shares');
    const created = await request(admin).post('/shares').send({ albumId: albumOf(imageId), blocks: ['gear'], imageSize: 'screen' });
    const html = (await request(publicApp()).get(created.body.data.path)).text;
    for (const text of ['Askar 91 FRA', 'Askar 0.8x', 'ZWO ASI585MC Air Duo', 'ZWO EFW', 'ZWO CAA', 'ZWO AM5', '487 mm']) expect(html, text).toContain(text);
    deleteOpticalConfig(config.id);
    for (const g of [...attached, reducer]) deleteGear(g.id);
  });

  it('names each filter as the frames do, with the filter it is', () => {
    const html = renderSharePage({
      title: 'Crescent Nebula', object: { name: 'Crescent Nebula', catalogId: 'NGC6888', type: null, constellation: null }, nights: ['2026-09-04'],
      acquisition: { rows: [
        { filter: 'H', filterGear: 'Askar D1', frames: 866, exposureSec: 155880 },
        { filter: 'SII', filterGear: null, frames: 260, exposureSec: 46800 },
      ], frames: 1126, exposureSec: 202680 },
      gear: null, sky: null, about: null, processing: null, note: '', imageWidth: null, imageHeight: null,
    }, { imageUrl: 'image.jpg', downloadUrl: null, cardUrl: null, pageUrl: null, fontBase: null, languages: false });
    expect(html).toContain('<span class="chip">H (Askar D1)</span>');
    expect(html).toContain('<td>H (Askar D1)</td>');
    expect(html).toContain('<td>SII</td>');
  });

  it('opens only a live, well-formed token', async () => {
    const now = new Date('2026-12-03T12:00:00Z');
    const { share, token } = createShare({ albumId: 'album_x', blocks: [], imageSize: 'screen', expiresInDays: 1 }, now);
    expect(resolveShareToken(token, now)?.id).toBe(share.id);
    expect(resolveShareToken(token, new Date('2026-12-04T12:00:01Z'))).toBeNull();
    expect(resolveShareToken(`${token.slice(0, -1)}${token.endsWith('A') ? 'B' : 'A'}`, now)).toBeNull();
    expect(resolveShareToken('../../etc/passwd', now)).toBeNull();
    revokeShare(share.id, now);
    expect(resolveShareToken(token, now)).toBeNull();
    for (const p of ['/s/', '/s/..%2F..%2Fnebulis.db', '/s/short', `/s/${token}/../../api/library/objects`]) {
      const res = await request(publicApp()).get(p);
      expect([404, 400], p).toContain(res.status);
      expect(res.text).not.toContain('"objectId"');
    }
  });

  it('keeps hidden blocks off the page, and refuses viewers and formats it cannot render', async () => {
    const imageId = (db.prepare<[], { id: string }>("SELECT id FROM sessionProcessedImages WHERE objectId = 'M31'").get())!.id;
    const admin = routeApp(sharesRouter, '/shares');
    const created = await request(admin).post('/shares').send({ albumId: albumOf(imageId), blocks: [], imageSize: 'full' });
    const page = await request(publicApp()).get(created.body.data.path);
    expect(page.text).not.toContain('Elendil');
    expect(page.text).not.toContain('″/px');
    expect(page.text).toContain('Download the full image');

    expect((await request(admin).post('/shares').set('x-test-role', 'viewer').send({ albumId: albumOf(imageId), blocks: [], imageSize: 'screen' })).status).toBe(403);
    expect((await request(admin).post('/shares').send({ albumId: 'nope', blocks: [], imageSize: 'screen' })).status).toBe(404);
    expect((await request(admin).post('/shares').send({ albumId: albumOf(imageId), blocks: ['secrets'], imageSize: 'screen' })).status).toBe(400);
  });
});
