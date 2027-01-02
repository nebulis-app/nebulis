/**
 * A night's start and end come from its filenames. A re-stack made in the Seestar app (`DSO_Stacked_…`) is named for when it was made,
 * so one made the next morning stretched the night to then: M16 read 9:00 PM to 6:06 AM with 47 minutes of frames.
 */
import fs from 'fs';
import path from 'path';
import request from 'supertest';
import { beforeAll, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(root, { recursive: true });
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(root, 'nebulis-night-times-test-'));
});

import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { reconcileLibraryIndex } from '../../server/lib/library/libraryIndex';
import { libraryRouter } from '../../server/routes/library';
import { routeApp } from './helpers/routeApp';

const app = routeApp(libraryRouter);

function file(id: string, name: string, night: string): void {
  fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
  stmts.upsertObject.run(id, id, 0, '2026-09-20T00:00:00Z', 0, null, id, null, null, null, null, null, null, null, null);
  fs.writeFileSync(path.join(LIBRARY_DIR, id, name), 'x');
  recordLibraryFile({ objectId: id, folderName: id, fileName: name, role: 'stacked', captureDate: night, captureTime: '220000', telescopeId: null } as never);
  stmts.addSessionStamped.run(id, night, null);
}

beforeAll(async () => {
  // M16: one evening's stacks, and a re-stack made the next morning.
  file('M16', 'Stacked_50_M16_10.0s_IRCUT_20261006-210000.jpg', '2026-10-06');
  file('M16', 'Stacked_120_M16_10.0s_IRCUT_20261006-214700.jpg', '2026-10-06');
  file('M16', 'DSO_Stacked_205_M16_10.0s_20261007_060600.jpg', '2026-10-06');
  // M17: the re-stack is all there is, so it is the only time there is to show.
  file('M17', 'DSO_Stacked_205_M17_10.0s_20261007_060600.jpg', '2026-10-06');
  await reconcileLibraryIndex({ full: true });
}, 60_000);

const clock = (stamp: string): string => /(\d{2}):?(\d{2}):?\d{2}$/.exec(stamp)!.slice(1, 3).join(':');

async function times(objectId: string): Promise<{ list: string[]; page: string[] }> {
  const rows = (await request(app).get('/observations')).body.data as { objectId: string; startTime: string; endTime: string }[];
  const row = rows.find(r => r.objectId === objectId)!;
  const detail = (await request(app).get(`/observations/${objectId}/2026-10-06`)).body.data;
  return { list: [clock(row.startTime), clock(row.endTime)], page: [clock(detail.startTime), clock(detail.endTime)] };
}

describe('a night with a re-stack made the next morning', () => {
  it('starts and ends with the evening\'s own files, in the list and on the page', async () => {
    expect(await times('M16')).toEqual({ list: ['21:00', '21:47'], page: ['21:00', '21:47'] });
  });

  it('uses the re-stack\'s time when the night has nothing else', async () => {
    expect(await times('M17')).toEqual({ list: ['06:06', '06:06'], page: ['06:06', '06:06'] });
  });
});
