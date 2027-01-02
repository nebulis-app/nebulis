/** The user's own picture of an object, for pages about their work. Null means only a catalog photo is left. */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { TEST_DATA_DIR } = vi.hoisted(() => {
  const dir = require('fs').mkdtempSync(require('path').join(require('os').tmpdir(), 'nebulis-own-pictures-')) as string;
  process.env.DATA_DIR = dir;
  process.env.LIBRARY_DIR = `${dir}/library`;
  return { TEST_DATA_DIR: dir };
});

import db from '../../server/lib/db';
import { ownPictures } from '../../server/lib/ownPictures';

const LIB = path.join(TEST_DATA_DIR, 'library');
function object(id: string, cover: string | null = null, chosen = 0) {
  db.prepare('INSERT INTO libraryObjects (objectId, folderName, lastImport, objectName, galleryImage, galleryImageUserSet) VALUES (?, ?, ?, ?, ?, ?)').run(id, id, '2026-01-01', id, cover, chosen);
}
function file(objectId: string, fileName: string, role = 'stacked', missing: string | null = null) {
  db.prepare('INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, importedAt, missingSince) VALUES (?, ?, ?, ?, ?, ?, ?)').run(objectId, `${objectId}/${fileName}`, fileName, fileName, role, '2026-01-01', missing);
}
function processed(objectId: string, filename: string, uploadedAt: string) {
  db.prepare('INSERT INTO sessionProcessedImages (id, objectId, date, filename, originalName, title, uploadedAt) VALUES (?, ?, ?, ?, ?, ?, ?)').run(`${objectId}-${filename}`, objectId, '2026-01-01', filename, filename, '', uploadedAt);
}

beforeAll(() => {
  object('MADE'); processed('MADE', 'old.jpg', '2025-01-01'); processed('MADE', 'new.jpg', '2025-06-01'); file('MADE', 'Stacked_900_MADE_10.0s_20250101-000000.jpg');
  object('STACK'); file('STACK', 'Stacked_12_STACK_10.0s_20260301-000000.jpg'); file('STACK', 'Stacked_300_STACK_10.0s_20260201-000000.jpg');
  file('STACK', 'Stacked_300_STACK_10.0s_20260201-000000_thn.jpg'); file('STACK', 'Stacked_999_STACK_10.0s_20260401-000000.fit'); file('STACK', 'Stacked_800_STACK_10.0s_20260402-000000.jpg', 'stacked', '2026-05-01');
  object('SUBS'); file('SUBS', 'Light_SUBS_10.0s_20260301-000000.jpg', 'sub');
  object('CHOSEN', 'CHOSEN/mine.jpg', 1); processed('CHOSEN', 'later.jpg', '2026-06-01');
  fs.mkdirSync(path.join(LIB, 'CHOSEN'), { recursive: true }); fs.writeFileSync(path.join(LIB, 'CHOSEN', 'mine.jpg'), 'x');
  object('GONE', 'GONE/deleted.jpg', 1); processed('GONE', 'kept.jpg', '2026-06-01');
  object('AUTO', 'AUTO/preview.png');
  fs.mkdirSync(path.join(LIB, 'AUTO'), { recursive: true }); fs.writeFileSync(path.join(LIB, 'AUTO', 'preview.png'), 'x');
  object('SKY', 'catalog-source:hubble', 1); processed('SKY', 'mine.jpg', '2026-06-01');
});
afterAll(() => fs.rmSync(TEST_DATA_DIR.startsWith(os.tmpdir()) ? TEST_DATA_DIR : '/nonexistent', { recursive: true, force: true }));

const urlOf = async (id: string) => decodeURIComponent((await ownPictures([id])).get(id)?.url ?? 'none');

describe('ownPictures', () => {
  it('takes the newest processed picture, whenever it was made, before any stack', async () => {
    expect(await urlOf('MADE')).toContain('new.jpg');
  });
  it('takes the deepest stack that can be shown when nothing was processed', async () => {
    expect(await urlOf('STACK')).toContain('Stacked_300_STACK_10.0s_20260201-000000.jpg');
  });
  it('has none for an object with only sub-frames', async () => {
    expect((await ownPictures(['SUBS'])).has('SUBS')).toBe(false);
  });
  it('keeps the cover the user chose, with its crop, unless the file is gone', async () => {
    expect(await urlOf('CHOSEN')).toContain('/objects/CHOSEN/thumbnail');
    expect(await urlOf('GONE')).toContain('kept.jpg');
  });
  it('takes the telescope picture the library found when there is no stack', async () => {
    expect(await urlOf('AUTO')).toContain('AUTO/preview.png');
  });
  it('does not take a chosen catalog photo for the user’s own', async () => {
    expect(await urlOf('SKY')).toContain('mine.jpg');
  });
  it('changes nothing on the object', async () => {
    const covers = () => db.prepare('SELECT objectId, galleryImage, galleryImageUserSet FROM libraryObjects ORDER BY objectId').all();
    const before = covers();
    await ownPictures(['MADE', 'STACK', 'SUBS', 'CHOSEN', 'GONE', 'SKY']);
    expect(covers()).toEqual(before);
  });
});
