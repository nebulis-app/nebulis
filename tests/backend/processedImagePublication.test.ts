import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-image-publication-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { addProcessedImage, deleteProcessedImage, getProcessedImageRecord, setProcessedImagePublication } from '../../server/lib/library/processed';
import { getAllLibraryImages } from '../../server/lib/library/gallery';

const OBJECT_ID = 'M31';
let server: http.Server;
let baseUrl: string;
let role = 'admin';

function stage(name: string): string {
  const p = path.join(LIBRARY_DIR, `.stage-${Math.random().toString(36).slice(2)}-${name}`);
  fs.writeFileSync(p, 'pixels');
  return p;
}

async function patch(url: string, body: unknown) {
  const res = await fetch(`${baseUrl}${url}`, { method: 'PATCH', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() as { data?: { notes?: string; publication?: Record<string, string | null> | null } } };
}

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.id = 't'; req.userId = 'u1'; req.userRole = role as 'admin'; next(); });
  app.use('/', libraryRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
afterAll(() => {
  server.close();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  role = 'admin';
  for (const t of ['libraryObjects', 'sessionProcessedImages', 'processedImagePublications']) db.prepare(`DELETE FROM ${t}`).run();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true });
  db.prepare('INSERT INTO libraryObjects (objectId, folderName, fileCount, lastImport) VALUES (?, ?, 0, ?)')
    .run(OBJECT_ID, OBJECT_ID, new Date().toISOString());
});

const AB = 'https://app.astrobin.com/i/abc123';
const RD = 'https://www.reddit.com/r/astrophotography/comments/1abcde/m31/';

describe('PATCH where a processed image was published', () => {
  it('accepts each address missing (no change), null (cleared) and set', async () => {
    const img = addProcessedImage(OBJECT_ID, null, stage('a.jpg'), 'a.jpg', 'image/jpeg', '', 'kept', null);
    const url = `/objects/${OBJECT_ID}/processed-images/${img.id}`;
    expect((await patch(url, {})).json.data?.publication).toBeNull();
    const set = await patch(url, { astrobinUrl: AB, redditUrl: RD });
    expect(set.status).toBe(200);
    expect(set.json.data?.publication).toMatchObject({ astrobinUrl: AB, redditUrl: RD });
    expect(set.json.data?.publication?.astrobinAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
    expect(set.json.data?.notes).toBe('kept');
    // Missing keeps the address; null clears it; both cleared is no publication.
    expect((await patch(url, { redditUrl: null })).json.data?.publication).toMatchObject({ astrobinUrl: AB, redditUrl: null, redditAt: null });
    expect((await patch(url, { astrobinUrl: '' })).json.data?.publication).toBeNull();
    // Notes and addresses in one request.
    const both = await patch(url, { notes: 'WBPP', redditUrl: 'https://redd.it/1abcde' });
    expect(both.json.data?.notes).toBe('WBPP');
    expect(both.json.data?.publication?.redditUrl).toBe('https://redd.it/1abcde');
  });

  it('keeps the day an address was given when it is sent again unchanged', () => {
    const img = addProcessedImage(OBJECT_ID, null, stage('d.jpg'), 'd.jpg', 'image/jpeg', '', '', null);
    setProcessedImagePublication(img.id, { astrobinUrl: AB }, new Date('2027-01-01T10:00:00Z'));
    setProcessedImagePublication(img.id, { astrobinUrl: AB, redditUrl: RD }, new Date('2027-01-02T10:00:00Z'));
    expect(getProcessedImageRecord(img.id)?.publication).toEqual({
      astrobinUrl: AB, astrobinAt: '2027-01-01T10:00:00.000Z', redditUrl: RD, redditAt: '2027-01-02T10:00:00.000Z',
    });
  });

  it('refuses an address on another site, not https, or not a string', async () => {
    const img = addProcessedImage(OBJECT_ID, null, stage('b.jpg'), 'b.jpg', 'image/jpeg', '', '', null);
    const url = `/objects/${OBJECT_ID}/processed-images/${img.id}`;
    expect((await patch(url, { astrobinUrl: 'https://astrobin.com.evil.example/i/x' })).status).toBe(422);
    expect((await patch(url, { astrobinUrl: 'http://www.astrobin.com/abc123/' })).status).toBe(422);
    expect((await patch(url, { redditUrl: 'https://example.com/r/astrophotography' })).status).toBe(422);
    expect((await patch(url, { redditUrl: 3 })).status).toBe(422);
    role = 'viewer';
    expect((await patch(url, { astrobinUrl: AB })).status).toBe(403);
  });

  it('shows in the gallery, and goes with the picture', async () => {
    const img = addProcessedImage(OBJECT_ID, null, stage('g.jpg'), 'g.jpg', 'image/jpeg', '', '', null);
    await patch(`/objects/${OBJECT_ID}/processed-images/${img.id}`, { redditUrl: RD });
    const entry = getAllLibraryImages().items.find(e => e.recordId === img.id);
    expect(entry?.publishedOn).toEqual(['reddit']);
    expect(entry?.publication).toEqual({ astrobinUrl: null, astrobinAt: null, redditUrl: RD, redditAt: expect.any(String) });
    deleteProcessedImage(img.id);
    expect(db.prepare('SELECT COUNT(*) AS n FROM processedImagePublications').get()).toEqual({ n: 0 });
  });
});
