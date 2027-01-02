import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import path from 'path';

const TEST_DATA_DIR = vi.hoisted(() => {
  const f = require('fs') as typeof import('fs');
  const p = require('path') as typeof import('path');
  const root = p.join(process.cwd(), '.test-tmp');
  f.mkdirSync(root, { recursive: true });
  return (process.env.DATA_DIR = f.mkdtempSync(p.join(root, 'nebulis-stack-count-')));
});

import { getLibraryDir } from '../../server/lib/libraryPath';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { getLocalObjects, stmts } from '../../server/lib/library/objects';
import { getLocalObservationDetail, getLocalObservations, getLocalSessions } from '../../server/lib/library/observations';

const DATE = '2026-11-15';

function add(objectId: string, names: string[]): void {
  stmts.upsertObject.run(objectId, objectId, names.length, new Date().toISOString(), 0, null, null, null, null, null, null, null, null, null, null);
  const dir = path.join(getLibraryDir(), objectId);
  fs.mkdirSync(dir, { recursive: true });
  for (const name of names) {
    fs.writeFileSync(path.join(dir, name), 'x'.repeat(50));
    recordLibraryFile({ objectId, relPath: `${objectId}/${name}`, fileName: name, captureDate: DATE, captureTime: '201010', bytes: 50 } as Parameters<typeof recordLibraryFile>[0]);
  }
}

beforeAll(() => {
  add('Jupiter', [`${DATE}-201010-Jupiter.jpg`, `${DATE}-201010-Jupiter_thn.jpg`, `${DATE}-202230-Jupiter.jpg`, `${DATE}-202230-Jupiter_thn.jpg`]);
  add('100%_real', [`${DATE}-201010-Real.jpg`]);
});
afterAll(() => { fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }); });

describe('how many stacks a night has', () => {
  it('leaves out the small copy a telescope keeps of each stack, everywhere the count is shown', async () => {
    expect(getLocalSessions('Jupiter').find(s => s.date === DATE)?.stackedCount).toBe(2);
    expect((await getLocalObservationDetail('Jupiter', DATE))?.stackedCount).toBe(2);
    expect((await getLocalObservations()).find(o => o.objectId === 'Jupiter')?.stackedCount).toBe(2);
  });
});

describe('a library search', () => {
  const found = (q: string) => getLocalObjects('', q).map(o => o.id);
  it('takes % and _ as typed, not as wildcards', () => {
    expect(found('%')).toEqual(['100%_real']);
    expect(found('_')).toEqual(['100%_real']);
    expect(found('0%_r')).toEqual(['100%_real']);
    expect(found('!')).toEqual([]);
    expect(found('jup')).toEqual(['Jupiter']);
  });
});
