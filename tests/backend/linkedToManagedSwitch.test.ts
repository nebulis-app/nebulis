import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-linkswitch-test-'));
  _process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { createProfile, updateSettingsData } from '../../server/lib/telescopes';
import { commitSource, deleteSource } from '../../server/lib/library/librarySources';
import { scanImportFolder } from '../../server/lib/library/folderScan';
import {
  commitFolderImport, runImport, claimImportLock, releaseImportLock, getImportStatus,
} from '../../server/lib/library/import';
import { getLocalObjects, ensureLibraryDir } from '../../server/lib/library/objects';
import { getLocalSessions } from '../../server/lib/library/observations';
import { contentFor } from './helpers/fitsBytes';

/**
 * Switching from "link my NAS copy of the Seestar" to "Nebulis imports from the Seestar":
 * unlink the folder, import the same folder with Copy into library, then sync the telescope.
 *
 * The NAS holds frames that were since deleted from the Seestar, so the copy is the only
 * way they reach the library, and the sync that follows must neither lose them nor add a
 * second copy of what both sides hold. The steps run in order and share one library.
 */

const SETTINGS = { importJpg: true, importFits: true, importSubFrames: true };

const NIGHT_1 = '20260407';
const NIGHT_2 = '20260409';
const stack = (obj: string, night: string, ext: string) => `MyWorks/${obj}/Stacked_30_${obj}_10.0s_IRCUT_${night}-210000.${ext}`;
const sub = (obj: string, night: string, time: string) => `MyWorks/${obj}_sub/Light_${obj}_10.0s_IRCUT_${night}-${time}.fit`;

const SUBS_KEPT = [sub('M42', NIGHT_1, '205530'), sub('NGC7000', NIGHT_1, '215530')];
const SUBS_DELETED_FROM_SCOPE = [sub('M42', NIGHT_1, '205500'), sub('M42', NIGHT_1, '205600'), sub('NGC7000', NIGHT_1, '215500')];
const STACKS = [stack('M42', NIGHT_1, 'jpg'), stack('M42', NIGHT_1, 'fit'), stack('NGC7000', NIGHT_1, 'jpg')];
/** Shot after the NAS was last synced: only on the telescope. */
const NEW_ON_SCOPE = [stack('M42', NIGHT_2, 'jpg'), sub('M42', NIGHT_2, '205500')];

const NAS_FILES = [...STACKS, ...SUBS_KEPT, ...SUBS_DELETED_FROM_SCOPE];
const SCOPE_FILES = [...STACKS, ...SUBS_KEPT, ...NEW_ON_SCOPE];
const names = (files: string[]) => files.map(f => path.basename(f)).sort();

/** Contents depend only on the path, so the NAS and telescope copies of a file are identical. */
function makeTree(tag: string, files: string[]): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), `nebulis-linkswitch-${tag}-`));
  for (const rel of files) {
    const abs = path.join(root, rel);
    fs.mkdirSync(path.dirname(abs), { recursive: true });
    fs.writeFileSync(abs, contentFor(rel, `bytes of ${rel}`));
  }
  return root;
}

const treeSnapshot = (root: string) =>
  (fs.readdirSync(root, { recursive: true }) as string[])
    .filter(rel => fs.statSync(path.join(root, rel)).isFile())
    .sort()
    .map(rel => `${rel}=${fs.readFileSync(path.join(root, rel), 'utf8')}`);

const rows = () => db.prepare<[], { objectId: string; originalName: string; sourceId: string | null }>(
  'SELECT objectId, originalName, sourceId FROM libraryFiles',
).all();

/** Capture files on disk in the managed library, at any depth. Thumbnails Nebulis derives are not captures. */
const libraryCaptureNames = () =>
  (fs.readdirSync(LIBRARY_DIR, { recursive: true }) as string[])
    .map(rel => path.basename(rel))
    .filter(name => /^(Stacked|Light)_.*\.(jpg|fit)$/.test(name) && !name.includes('_thn'))
    .sort();

const objectIds = () => getLocalObjects().map(o => o.id).sort();
const nights = (objectId: string) => getLocalSessions(objectId).map(s => s.date).sort();

let nas: string;
let scope: string;
let sourceId: string;
let telescopeId: string;
let nasBefore: string[];
let linkedNights: Record<string, string[]>;

async function syncTelescope(): Promise<void> {
  expect(claimImportLock()).toBe(true);
  try {
    await runImport(undefined, undefined, { telescopeId });
  } finally {
    releaseImportLock();
  }
  expect(getImportStatus().error).toBeNull();
}

beforeAll(() => {
  vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline in tests')));
  ensureLibraryDir();
  updateSettingsData({ groupObservingNights: true, ...SETTINGS });
  nas = makeTree('nas', NAS_FILES);
  scope = makeTree('scope', SCOPE_FILES);
  nasBefore = treeSnapshot(nas);
  telescopeId = createProfile({
    name: 'Seestar S50', kind: 'seestar-s50', connectionType: 'local', localPath: scope, importSubFrames: true,
  }).id;
});

afterAll(() => {
  vi.unstubAllGlobals();
  for (const dir of [TEST_DATA_DIR, nas, scope]) fs.rmSync(dir, { recursive: true, force: true });
});

describe('switching a linked NAS folder to telescope import', () => {
  it('starts from a linked folder that copied nothing', async () => {
    ({ sourceId } = await commitSource(nas, SETTINGS, { label: 'NAS' }));

    expect(objectIds()).toEqual(['M42', 'NGC7000']);
    expect(names(rows().map(r => r.originalName))).toEqual(names(NAS_FILES));
    expect(rows().every(r => r.sourceId === sourceId)).toBe(true);
    expect(libraryCaptureNames()).toEqual([]);
    linkedNights = { M42: nights('M42'), NGC7000: nights('NGC7000') };
  });

  it('unlinking removes the objects from the library and leaves the NAS alone', () => {
    deleteSource(sourceId);

    expect(objectIds()).toEqual([]);
    expect(rows()).toEqual([]);
    expect(treeSnapshot(nas)).toEqual(nasBefore);
  });

  it('copying the same folder in brings every object and frame back as library files', async () => {
    const scan = await scanImportFolder(nas, SETTINGS, 'seestar-s50');
    await commitFolderImport({
      rootPath: nas,
      telescopeId,
      importFits: true,
      importSubFrames: true,
      objects: scan.objects.map(o => ({
        folderName: o.folderName,
        targetObjectId: o.targetObjectId ?? o.folderName,
        targetFolderName: o.targetObjectId ?? o.folderName,
        sessionMap: {},
      })),
    });

    expect(getImportStatus().error).toBeNull();
    expect(objectIds()).toEqual(['M42', 'NGC7000']);
    expect(libraryCaptureNames()).toEqual(names(NAS_FILES));
    expect(names(rows().map(r => r.originalName))).toEqual(names(NAS_FILES));
    expect(rows().every(r => r.sourceId === null)).toBe(true);
    expect({ M42: nights('M42'), NGC7000: nights('NGC7000') }).toEqual(linkedNights);
    expect(treeSnapshot(nas)).toEqual(nasBefore);
  });

  it('the telescope sync adds only what is new and duplicates nothing', async () => {
    const copied = rows().map(r => r.originalName);

    await syncTelescope();

    // What both sides hold is recognized, not fetched again.
    expect(getImportStatus().skippedFiles).toBe(SCOPE_FILES.length - NEW_ON_SCOPE.length);
    expect(rows().map(r => r.originalName)).toEqual(expect.arrayContaining(copied));

    const expected = names([...NAS_FILES, ...NEW_ON_SCOPE]);
    expect(libraryCaptureNames()).toEqual(expected);
    expect(names(rows().map(r => r.originalName))).toEqual(expected);
    expect(nights('M42')).toEqual([...linkedNights.M42, '2026-04-09'].sort());
    expect(nights('NGC7000')).toEqual(linkedNights.NGC7000);
  });

  it('a second sync changes nothing, keeping frames the telescope no longer has', async () => {
    const before = names(rows().map(r => r.originalName));

    await syncTelescope();

    expect(names(rows().map(r => r.originalName))).toEqual(before);
    expect(libraryCaptureNames()).toEqual(before);
  });
});
