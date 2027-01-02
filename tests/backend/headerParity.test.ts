/**
 * Do the Library and Observations headers agree? One library with every case that has split them: nights with a picture,
 * nights logged without one, a mosaic beside its object (on the same night and on another), an object with no night at
 * all and a deleted object. Each header's own summary is worked out from the routes the page reads.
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
  process.env.DATA_DIR = _fs.mkdtempSync(_path.join(root, 'nebulis-header-parity-test-'));
});

import db from '../../server/lib/db';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { reconcileLibraryIndex } from '../../server/lib/library/libraryIndex';
import { libraryRouter } from '../../server/routes/library';
import { summarizeLibrary } from '../../src/lib/librarySummary';
import { summarize } from '../../src/lib/observationStats';
import { baseIdLookup } from '../../src/lib/variantFamily';
import type { ObservationSummary } from '../../src/lib/api/observations';
import type { AstroObject } from '../../src/types';
import { routeApp } from './helpers/routeApp';

function object(id: string, catalogId = id, deleted = 0): void {
  fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
  stmts.upsertObject.run(id, id, 0, '2026-09-20T00:00:00Z', 0, null, catalogId, null, null, null, null, null, null, null, null);
  if (deleted) db.prepare('UPDATE libraryObjects SET deleted = 1 WHERE objectId = ?').run(id);
}
function picture(id: string, night: string): void {
  const name = `Stacked_10_${id}_10.0s_IRCUT_${night.replaceAll('-', '')}-220000.jpg`;
  fs.writeFileSync(path.join(LIBRARY_DIR, id, name), 'x');
  recordLibraryFile({ objectId: id, folderName: id, fileName: name, role: 'stacked', captureDate: night, captureTime: '220000', telescopeId: null } as never);
  stmts.addSessionStamped.run(id, night, null);
}
const logged = (id: string, night: string) => stmts.addSessionStamped.run(id, night, null);

let cards: AstroObject[];
let rows: ObservationSummary[];

beforeAll(async () => {
  object('M42');
  object('M42_mosaic', 'M42');
  object('M31');
  object('M13');
  object('M57', 'M57', 1);
  picture('M42', '2026-09-01');
  picture('M42_mosaic', '2026-09-01'); // the same object on the same night: one observation
  picture('M42_mosaic', '2026-09-02');
  logged('M42', '2026-09-03'); // no picture, on a date nothing else has
  logged('M42', '2026-09-02'); // the mosaic was shot that night: already an observation
  picture('M31', '2026-09-01');
  logged('M31', '2026-09-10');
  picture('M57', '2026-09-05'); // deleted
  await reconcileLibraryIndex({ full: true });
  const app = routeApp(libraryRouter);
  cards = (await request(app).get('/objects')).body.data as AstroObject[];
  rows = (await request(app).get('/observations')).body.data as ObservationSummary[];
}, 60_000);

describe('the Library and Observations headers', () => {
  const observationsHeader = () => summarize(rows, baseIdLookup(cards), cards.length);

  it('count the same objects', () => {
    expect(summarizeLibrary(cards).objects).toBe(3); // M42, M31 and M13, which has no night
    expect(observationsHeader().objects).toBe(3);
  });

  it('count the same observations: one object on one night with a picture', () => {
    expect(summarizeLibrary(cards).observations).toBe(3);
    expect(observationsHeader().observations).toBe(3);
  });

  it('count every night out, pictured or not, and say how many observations have no picture', () => {
    const totals = observationsHeader();
    expect(totals).toMatchObject({ nights: 4, withoutPictures: 2, files: 4, firstDate: '2026-09-01', lastDate: '2026-09-10' });
    // They stay listed.
    expect(rows.filter(r => !r.hasPicture).map(r => `${r.objectId} ${r.date}`).sort())
      .toEqual(['M31 2026-09-10', 'M42 2026-09-02', 'M42 2026-09-03']);
  });

  it('count only what was observed for the share cards', () => {
    expect(observationsHeader().observedObjects).toBe(2);
  });
});
