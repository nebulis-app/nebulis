import { describe, it, expect, afterAll, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-importmapping-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts, deleteLocalObject } from '../../server/lib/library/objects';
import { recordLibraryFiles } from '../../server/lib/library/libraryFiles';
import { resolveImportObjectId, createImportObjectIdResolver } from '../../server/lib/library/importObjectId';
import { isContainerFolder, groupByTarget } from '../../server/lib/library/objectDiscovery';
import {
  deleteLocalSession, deletedFileKeys, healLateStackNights,
} from '../../server/lib/library/observations';
import { deletedFileKey } from '../../server/lib/library/importPlan';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

function seed(objectId: string, files: string[], folder = objectId): string {
  const dir = path.join(LIBRARY_DIR, folder);
  fs.mkdirSync(dir, { recursive: true });
  stmts.upsertObject.run(objectId, folder, files.length, new Date().toISOString(), 0, null,
    objectId, objectId, 'Star', '', '', null, null, null, null);
  for (const name of files) fs.writeFileSync(path.join(dir, name), 'x');
  recordLibraryFiles(files.map(fileName => ({ objectId, folderName: folder, fileName, bytes: 1 })));
  return dir;
}

const sessions = (objectId: string) => db.prepare<[string], { date: string }>(
  'SELECT date FROM librarySessions WHERE objectId = ? ORDER BY date').all(objectId).map(r => r.date);

describe('names that differ only in capitals', () => {
  it('map to the object already in the library', () => {
    seed('Vega', []);
    expect(resolveImportObjectId('vega')).toBe('Vega');
    expect(resolveImportObjectId('VE GA')).toBe('Vega');
  });

  it('map to one object even when neither exists yet', () => {
    const resolve = createImportObjectIdResolver();
    expect(resolve('My Target')).toBe('MyTarget');
    expect(resolve('my target')).toBe('MyTarget');
  });

  it('deleting one of an existing pair leaves the other object its files', async () => {
    const night = '20240115-220000';
    const dir = seed('Deneb', [`Stacked_10_Deneb_10.0s_IRCUT_${night}.jpg`]);
    seed('deneb', [`Stacked_10_deneb_10.0s_IRCUT_20240120-220000.jpg`], 'Deneb');

    await deleteLocalObject('deneb');

    expect(fs.readdirSync(dir)).toEqual([`Stacked_10_Deneb_10.0s_IRCUT_${night}.jpg`]);
  });

  it('deleting a night of one leaves the other object’s files of that night', async () => {
    const dir = seed('Altair', ['Stacked_10_Altair_10.0s_IRCUT_20240115-220000.jpg']);
    seed('altair', ['Stacked_11_altair_10.0s_IRCUT_20240115-230000.jpg'], 'Altair');

    await deleteLocalSession('altair', '2024-01-15');

    expect(fs.readdirSync(dir).filter(n => !n.startsWith('.'))).toEqual(['Stacked_10_Altair_10.0s_IRCUT_20240115-220000.jpg']);
  });
});

describe('planet videos', () => {
  it('are split by planet like planet photos', () => {
    expect(isContainerFolder('Planetary_video')).toBe(true);
    const { byTarget, unnamed } = groupByTarget([
      '2026-11-07-061400-Jupiter_thn.jpg', '2026-11-07-062611-Jupiter-RAW.avi', '2026-11-07-062611-Jupiter-RAW.avi.txt',
      '2026-11-07-062611-Jupiter-RAW_thn.jpg', 'Video_Stacked_Jupiter_20261114-193154.jpg',
      'Video_Stacked_Jupiter_20261114-193154_thn.jpg', '2026-11-14-190859-Saturn_thn.jpg',
    ]);
    expect([...byTarget.keys()].sort()).toEqual(['Jupiter', 'Saturn']);
    expect(unnamed).toEqual([]);
  });
});

describe('common names', () => {
  it.each([
    ['Andromeda Galaxy_mosaic', 'M31_mosaic'],
    ['Andromeda', 'M31'],
    ['Horsehead', 'IC434'],
    ['Pelican', 'IC5070'],
  ])('%s is %s', (folder, id) => {
    expect(resolveImportObjectId(folder, () => false)).toBe(id);
  });
});

describe('comets', () => {
  it.each(['C-2023 A3', 'C2023A3', 'Comet C-2023 A3', 'C-2023 A3 (Tsuchinshan-ATLAS)'])('%s is one object', name => {
    expect(resolveImportObjectId(name, () => false)).toBe('C-2023A3');
  });

  it('stays with a comet object the library already has under another spelling', () => {
    seed('C2025R3PANSTARRS', []);
    expect(resolveImportObjectId('C-2025 R3')).toBe('C2025R3PANSTARRS');
  });
});

describe('the morning stack repair', () => {
  it('lists the new night even when the old one keeps other files, without reading any folder', () => {
    seed('M57', ['Stacked_44_M57_30.0s_IRCUT_20261111-070036.jpg', 'Stacked_100_M57_30.0s_IRCUT_20261111-220000.jpg']);
    stmts.addSession.run('M57', '2026-11-11');
    const spy = vi.spyOn(fs, 'readdirSync');

    healLateStackNights();

    expect(spy).not.toHaveBeenCalled();
    spy.mockRestore();
    expect(sessions('M57')).toEqual(['2026-11-10', '2026-11-11']);
  });
});

describe('a deleted night whose files were renamed on import', () => {
  it('is also remembered under the name the source uses', async () => {
    seed('M56', []);
    const fileName = 'light_20240115-220000.jpg';
    fs.writeFileSync(path.join(LIBRARY_DIR, 'M56', fileName), 'x');
    recordLibraryFiles([{ objectId: 'M56', folderName: 'M56', fileName, originalName: 'light.jpg', bytes: 1 }]);
    stmts.addSession.run('M56', '2024-01-15');

    await deleteLocalSession('M56', '2024-01-15');

    expect(deletedFileKeys('M56').has(deletedFileKey('light.jpg', 1))).toBe(true);
  });
});
