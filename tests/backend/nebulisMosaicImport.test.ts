import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-mosaic-panel-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import os from 'os';
import { runImport, claimImportLock, releaseImportLock } from '../../server/lib/library/import';
import { getLibraryFilesForObject } from '../../server/lib/library/libraryFiles';
import { getLocalSessions } from '../../server/lib/library/observations';
import { resolveImportObjectId } from '../../server/lib/library/importObjectId';
import { identifyObjectFromFolderName } from '../../server/lib/library/objectIdentification';
import { setDesignationRedirect } from '../../server/lib/library/designationRedirects';
import { listSubFrameCandidates } from '../../server/lib/library/importListing';
import { createProfile, updateSettingsData, getProfileById } from '../../server/lib/telescopes';
import { LIBRARY_DIR } from '../../server/lib/paths';
import db from '../../server/lib/db';
import { stubFits } from './helpers/fitsBytes';

const NAME = "Barnard's Merope Nebula";
let sharePath: string;

const frame = (panel: string, time: string) => `Stacked_10_${panel}_10.0s_IRCUT_20240320-${time}.fit`;

function seedShare(base: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nebulis-mosaic-share-'));
  for (const [rc, time] of [['r1c1', '210000'], ['r1c2', '213000']]) {
    const panel = `${base} ${rc}`;
    fs.mkdirSync(path.join(root, panel), { recursive: true });
    fs.writeFileSync(path.join(root, panel, frame(panel, time)), stubFits(`frame-${panel}`));
  }
  return root;
}

async function importShare(profileId?: string): Promise<string> {
  const profile = (profileId ? getProfileById(profileId) : null)
    ?? createProfile({ name: 'Scope', kind: 'other', connectionType: 'local', localPath: sharePath });
  expect(claimImportLock()).toBe(true);
  try {
    await runImport(undefined, undefined, { telescopeId: profile.id });
  } finally {
    releaseImportLock();
  }
  return profile.id;
}

const objectIds = () => (db.prepare('SELECT objectId FROM libraryObjects ORDER BY objectId').all() as { objectId: string }[]).map(r => r.objectId);
const fileNames = (id: string) => getLibraryFilesForObject(id).map(r => r.fileName).sort();

beforeAll(() => { vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests'))); });
afterAll(() => {
  vi.unstubAllGlobals();
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});
beforeEach(() => {
  for (const t of ['libraryFiles', 'libraryObjects', 'librarySessions', 'libraryDeletedSessions', 'telescopeProfiles', 'objectDesignationRedirects']) {
    db.prepare(`DELETE FROM ${t}`).run();
  }
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(LIBRARY_DIR, { recursive: true });
  updateSettingsData({ groupObservingNights: true, importJpg: true, importFits: true, importThumbnails: true });
});

describe('Nebulis mosaic panel names', () => {
  it('resolves every panel of a mosaic to one _mosaic object', () => {
    const first = resolveImportObjectId(`${NAME} r1c1`);
    expect(first).toMatch(/_mosaic$/);
    expect(resolveImportObjectId(`${NAME} r2c2`)).toBe(first);
    expect(resolveImportObjectId('M 42 r1c1')).toBe('M42_mosaic');
    expect(identifyObjectFromFolderName('M 42 r2c3')?.targetObjectId).toBe('M42_mosaic');
  });

  it('leaves names that only look similar alone', () => {
    expect(resolveImportObjectId('Barnardr1c1')).toBe('Barnardr1c1');
    expect(resolveImportObjectId('M 42')).toBe('M42');
  });

  it('imports the panels of a mosaic as one object', async () => {
    sharePath = seedShare(NAME);
    const id = resolveImportObjectId(`${NAME} r1c1`);
    await importShare();
    expect(objectIds()).toEqual([id]);
    expect(fileNames(id)).toEqual([frame(`${NAME} r1c1`, '210000'), frame(`${NAME} r1c2`, '213000')]);
  });

  it.each([
    ['separate panel objects', NAME, (rc: string) => `${NAME.replace(/\s+/g, '')}${rc}`],
    ['the plain target', 'M 42', () => 'M42'],
  ])('merges panels an earlier import filed as %s', async (_label, base, oldId) => {
    sharePath = seedShare(base);
    // A redirect for the exact folder name reproduces where the old import put each panel.
    for (const rc of ['r1c1', 'r1c2']) setDesignationRedirect(`${base.replace(/\s+/g, '')}${rc}`, oldId(rc));
    const profileId = await importShare();
    expect(objectIds()).toContain(oldId('r1c1'));
    db.prepare('DELETE FROM objectDesignationRedirects').run();

    await importShare(profileId);
    await importShare(profileId);

    const target = resolveImportObjectId(`${base} r1c1`);
    expect(fileNames(target)).toEqual([frame(`${base} r1c1`, '210000'), frame(`${base} r1c2`, '213000')]);
    expect(getLocalSessions(target)).toHaveLength(1);
    if (base !== 'M 42') expect(objectIds()).toEqual([target]);
    else expect(fileNames('M42')).toEqual([]);
  });

  it('lists the sub-frames of every panel for a night', async () => {
    sharePath = seedShare(NAME);
    const subs = ['r1c1', 'r1c2'].map((rc, i) => {
      const panel = `${NAME} ${rc}`;
      const name = `Light_${panel}_10.0s_IRCUT_20240320-22000${i}.fit`;
      fs.mkdirSync(path.join(sharePath, `${panel}_sub`), { recursive: true });
      fs.writeFileSync(path.join(sharePath, `${panel}_sub`, name), stubFits(`sub-${panel}`));
      return name;
    });
    const profile = createProfile({ name: 'Scope', kind: 'other', connectionType: 'local', localPath: sharePath });
    const listing = await listSubFrameCandidates({
      profile: getProfileById(profile.id)!,
      targetObjectId: resolveImportObjectId(`${NAME} r1c1`),
      targetDate: '2024-03-20',
      objectLayout: 'flat',
      walkerBase: '',
      cached: (_key, load) => load(),
    });
    expect(listing.candidates?.map(c => c.originalName).sort()).toEqual(subs);
  });
});
