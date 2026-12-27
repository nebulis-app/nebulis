import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Redirect DATA_DIR before any server module loads (paths.ts captures it at import time).
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-export-night-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import path from 'path';
import db from '../../server/lib/db';
import { exportPicture } from '../../server/lib/imageEdit/service';
import { idForLibraryFile } from '../../server/lib/imageEdit/sources';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { getLocalSessions } from '../../server/lib/library/observations';
import { addProcessedImage, getProcessedImages } from '../../server/lib/library/processed';
import { getRunDates } from '../../server/lib/library/processingRuns';
import { stmts } from '../../server/lib/library/objects';
import { RecipeSchema } from '../../server/lib/imageEdit/schemas';
import { updateSettingsData } from '../../server/lib/telescopes';
import { LIBRARY_DIR } from '../../server/lib/paths';

const FIXTURES = path.resolve(__dirname, '../fixtures/processing');
const INPUT = path.join(FIXTURES, 'input.fit');
const manifest = JSON.parse(fs.readFileSync(path.join(FIXTURES, 'recipes.json'), 'utf8')) as { cases: { name: string; recipe: unknown }[] };
const RECIPE = RecipeSchema.parse(manifest.cases.find(c => c.name === 'linked')?.recipe);

const OBJECT_ID = 'M106';
const NIGHT = '2026-11-16', MORNING_AFTER = '2026-11-17';

/** Puts a stack in the library the way an import does, and returns the id it is processed under. */
function stackTakenAt(captureTime: string, sessionDateOverride: string | null = null): string {
  const fileName = `Stacked_30_M106_10.0s_IRCUT_20261117-${captureTime}.fit`;
  fs.copyFileSync(INPUT, path.join(LIBRARY_DIR, OBJECT_ID, fileName));
  recordLibraryFile({ objectId: OBJECT_ID, folderName: OBJECT_ID, sessionFolder: null, fileName, captureDate: MORNING_AFTER, captureTime, sessionDateOverride });
  return idForLibraryFile(`${OBJECT_ID}/${fileName}`);
}

beforeEach(() => {
  for (const table of ['libraryFiles', 'librarySessions', 'sessionProcessedImages', 'imageEditSources', 'imageEdits']) db.prepare(`DELETE FROM ${table}`).run();
  fs.rmSync(LIBRARY_DIR, { recursive: true, force: true });
  fs.mkdirSync(path.join(LIBRARY_DIR, OBJECT_ID), { recursive: true });
  updateSettingsData({ groupObservingNights: true });
  stmts.upsertObject.run(OBJECT_ID, OBJECT_ID, 0, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
});

afterAll(() => { fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }); });

describe('the night a processed picture is saved under', () => {
  it('is the observing night of a stack taken after midnight, with no second night', async () => {
    stmts.addSession.run(OBJECT_ID, NIGHT);
    const saved = await exportPicture(stackTakenAt('063400'), RECIPE, 'jpeg');

    expect(saved.date).toBe(NIGHT);
    expect(getRunDates(saved.runId)).toEqual([NIGHT]);
    expect(getProcessedImages(OBJECT_ID, NIGHT).map(p => p.id)).toEqual([saved.id]);
    expect(getLocalSessions(OBJECT_ID).map(s => s.date)).toEqual([NIGHT]);
  });

  it('is the same date for a stack taken in the evening', async () => {
    expect((await exportPicture(stackTakenAt('213400'), RECIPE, 'jpeg')).date).toBe(MORNING_AFTER);
  });

  it('is the calendar date when nights are not grouped', async () => {
    updateSettingsData({ groupObservingNights: false });
    expect((await exportPicture(stackTakenAt('063400'), RECIPE, 'jpeg')).date).toBe(MORNING_AFTER);
  });

  it('is the night a person pinned the stack to', async () => {
    expect((await exportPicture(stackTakenAt('063400', '2026-11-20'), RECIPE, 'jpeg')).date).toBe('2026-11-20');
  });

  it('is the date a processed FITS was filed under, never worked out again', async () => {
    const upload = path.join(TEST_DATA_DIR, 'upload.fit');
    fs.copyFileSync(INPUT, upload);
    const source = addProcessedImage(OBJECT_ID, MORNING_AFTER, upload, 'Stacked_30_M106_10.0s_IRCUT_20261117-063400.fit', 'image/fits', '', '');
    expect((await exportPicture(source.id, RECIPE, 'jpeg')).date).toBe(MORNING_AFTER);
  });
});
