/**
 * The change counter and what is stored under it: a stored answer must follow every way a file row changes, and an
 * unchanged library must be answered without reading a file row.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';
import db from '../../server/lib/db';
import { stmts } from '../../server/lib/library/objects';
import { recordLibraryFile } from '../../server/lib/library/libraryFiles';
import { libraryChangeNumber, objectFingerprint } from '../../server/lib/library/storedTotals';
import { getLocalObservations, reassignSessionTelescope, warmCalendar } from '../../server/lib/library/observations';
import { createProfile, updateSettingsData } from '../../server/lib/telescopes';
import { getTelescopeNightRate } from '../../server/lib/trainRate';
import { getLibraryObjectSizes } from '../../server/lib/library/storageSizes';
import { getAllLibraryImages } from '../../server/lib/library/gallery';
import { pendingFiles } from '../../server/lib/annotate/autoSolve';
import { collectFromWindows } from '../../server/lib/library/fileWindows';

const NIGHT = '2026-09-01';

function addObject(id: string): void {
  stmts.upsertObject.run(id, id, 0, new Date().toISOString(), 0, null, id, null, null, null, null, null, null, null, null);
  stmts.addSessionStamped.run(id, NIGHT, null);
  db.prepare("UPDATE libraryObjects SET indexedAt = '2026-09-02T00:00:00Z' WHERE objectId = ?").run(id);
  db.prepare("INSERT OR REPLACE INTO libraryDirScan (objectId, dirRel, mtimeMs, scannedAt) VALUES (?, '', 0, 'x')").run(id);
}
function addSub(id: string, n: number, telescopeId: string | null = null): string {
  const fileName = `Light_${id}_10.0s_IRCUT_20260901-22${String(n).padStart(2, '0')}00.fit`;
  recordLibraryFile({ objectId: id, folderName: id, fileName, role: 'sub', captureDate: NIGHT, captureTime: `22${String(n).padStart(2, '0')}00`, telescopeId } as never);
  return `${id}/${fileName}`;
}
const night = (id: string) => getLocalObservations().find(o => o.objectId === id && o.date === NIGHT);

/** Rows of libraryFiles handed to the server while `work` runs, or only those of a query about `objectId`. */
async function fileRowsRead(work: () => unknown, objectId?: string): Promise<number> {
  const proto = Object.getPrototypeOf(db.prepare('SELECT 1')) as { all: (...a: unknown[]) => unknown[] };
  const all = proto.all;
  let rows = 0;
  proto.all = function (this: { source: string }, ...args: unknown[]) {
    const out = all.apply(this, args);
    if (/\blibraryFiles\b/.test(this.source) && (!objectId || args.includes(objectId))) rows += out.length;
    return out;
  };
  try { await work(); } finally { proto.all = all; }
  return rows;
}

beforeEach(() => {
  for (const t of ['libraryFiles', 'librarySessions', 'libraryObjects', 'objectIntegrationTotals', 'libraryDirScan']) db.prepare(`DELETE FROM ${t}`).run();
  updateSettingsData({ groupObservingNights: true });
  addObject('M31');
  addObject('M42');
});

describe('the change counter', () => {
  const change = (work: () => void): string[] => {
    const before = { library: libraryChangeNumber(), M31: objectFingerprint('M31', 'record'), M42: objectFingerprint('M42', 'record') };
    work();
    return [
      ...(libraryChangeNumber() !== before.library ? ['library'] : []),
      ...(['M31', 'M42'] as const).filter(id => objectFingerprint(id, 'record') !== before[id]),
    ];
  };

  it('moves for the library and the object when a file is added, changed, moved or removed', () => {
    let rel = '';
    expect(change(() => { rel = addSub('M31', 1); })).toEqual(['library', 'M31']);
    expect(change(() => { db.prepare("UPDATE libraryFiles SET missingSince = 'x' WHERE relPath = ?").run(rel); })).toEqual(['library', 'M31']);
    expect(change(() => { db.prepare("UPDATE libraryFiles SET sessionDateOverride = '2026-08-01' WHERE relPath = ?").run(rel); })).toEqual(['library', 'M31']);
    expect(change(() => { db.prepare("UPDATE libraryFiles SET objectId = 'M42' WHERE relPath = ?").run(rel); })).toEqual(['library', 'M31', 'M42']);
    expect(change(() => { db.prepare('DELETE FROM libraryFiles WHERE relPath = ?').run(rel); })).toEqual(['library', 'M42']);
  });

  it('stays when a write changes nothing a reader uses', () => {
    const rel = addSub('M31', 1);
    expect(change(() => { db.prepare('UPDATE libraryFiles SET bytes = bytes, parserVersion = 99 WHERE relPath = ?').run(rel); })).toEqual([]);
  });

  it('never returns to an earlier value when an object is emptied and filled again', () => {
    addSub('M31', 1);
    const before = objectFingerprint('M31', 'record');
    db.prepare("DELETE FROM libraryFiles WHERE objectId = 'M31'").run();
    addSub('M31', 1);
    expect(objectFingerprint('M31', 'record')).not.toBe(before);
  });
});

describe('the stored calendar', () => {
  it('reads no file row when nothing changed, and only the changed object otherwise', async () => {
    for (let n = 0; n < 20; n++) { addSub('M31', n); addSub('M42', n); }
    const first = getLocalObservations();
    expect(await fileRowsRead(() => { expect(getLocalObservations()).toEqual(first); })).toBe(0);
    addSub('M42', 30);
    expect(await fileRowsRead(() => warmCalendar(), 'M31')).toBe(0);
    expect(await fileRowsRead(() => { expect(night('M42')?.fileCount).toBe(21); })).toBe(0);
  });

  it('follows a deleted night, a logged night, the night grouping setting and a telescope change', () => {
    const [a, b] = ['A', 'B'].map(name => createProfile({ name, kind: 'seestar-s50' } as never).id) as [string, string];
    addSub('M31', 1, a);
    recordLibraryFile({ objectId: 'M31', folderName: 'M31', fileName: 'Light_M31_10.0s_IRCUT_20260902-020000.fit', role: 'sub', captureDate: '2026-09-02', captureTime: '020000', telescopeId: a } as never);
    expect(night('M31')).toMatchObject({ fileCount: 2, telescopeId: a });

    expect(reassignSessionTelescope('M31', NIGHT, b)).toBe(true);
    expect(night('M31')?.telescopeId).toBe(b);

    updateSettingsData({ groupObservingNights: false });
    expect(night('M31')?.fileCount).toBe(1);
    updateSettingsData({ groupObservingNights: true });
    expect(night('M31')?.fileCount).toBe(2);

    stmts.addSessionStamped.run('M31', '2026-07-07', null);
    expect(getLocalObservations().some(o => o.objectId === 'M31' && o.date === '2026-07-07')).toBe(true);
  });
});

describe('the night rate and the Storage sizes', () => {
  const header = (rel: string, seconds: number): void => {
    db.prepare(`INSERT INTO subFrameHeaderCache (relPath, bytes, mtimeMs, rawFilter, exposureSec, cachedAt) VALUES (?, 1, 1, NULL, ?, 'x')
      ON CONFLICT(relPath) DO UPDATE SET exposureSec = excluded.exposureSec`).run(rel, seconds);
  };

  it('follows a header read later, a header read again, a review and a review taken back', async () => {
    db.prepare('DELETE FROM subFrameHeaderCache').run();
    db.prepare('DELETE FROM frameReview').run();
    const id = createProfile({ name: 'Rate', kind: 'seestar-s50' } as never).id;
    const rels = Array.from({ length: 20 }, (_, n) => addSub('M31', n, id));
    db.prepare("UPDATE libraryFiles SET sessionDateOverride = '2026-08-30' WHERE relPath = ?").run(rels[0]);
    db.prepare("UPDATE libraryFiles SET sessionDateOverride = '2026-08-30' WHERE relPath = ?").run(rels[1]);
    // From the names: 2 and 18 subs of 10 seconds.
    expect(await getTelescopeNightRate(id)).toMatchObject({ nights: 2, medianNightSec: 100, reviewedFrames: 0 });
    header(rels[0]!, 30);
    expect((await getTelescopeNightRate(id)).medianNightSec).toBe(110);
    header(rels[0]!, 50);
    expect((await getTelescopeNightRate(id)).medianNightSec).toBe(120);

    const review = db.prepare("INSERT INTO frameReview (relPath, keep, decidedAt) VALUES (?, ?, 'x') ON CONFLICT(relPath) DO UPDATE SET keep = excluded.keep");
    for (const rel of rels) review.run(rel, 1);
    expect(await getTelescopeNightRate(id)).toMatchObject({ reviewedFrames: 20, keptRatio: 1 });
    review.run(rels[0], 0);
    expect((await getTelescopeNightRate(id)).keptRatio).toBe(0.95);
    db.prepare('DELETE FROM frameReview WHERE relPath = ?').run(rels[0]);
    expect((await getTelescopeNightRate(id)).reviewedFrames).toBe(19);
    // Only the jump from object to object, never their files.
    expect(await fileRowsRead(() => getTelescopeNightRate(id))).toBe(0);
  });

  it('adds up each object once, and again when a file changes', async () => {
    const rel = addSub('M31', 1);
    addSub('M42', 1);
    db.prepare('UPDATE libraryFiles SET bytes = 100').run();
    expect(await getLibraryObjectSizes()).toMatchObject([{ size: 100, fileCount: 1 }, { size: 100, fileCount: 1 }]);
    db.prepare('UPDATE libraryFiles SET bytes = 300 WHERE relPath = ?').run(rel);
    expect((await getLibraryObjectSizes())[0]).toMatchObject({ objectId: 'M31', size: 300 });
    db.prepare("UPDATE libraryFiles SET missingSince = 'x' WHERE relPath = ?").run(rel);
    expect((await getLibraryObjectSizes()).map(o => o.objectId)).toEqual(['M42']);
  });
});

describe('the Gallery and the background jobs', () => {
  it('lists the pictures without reading the sub-frames, and notices a new one', async () => {
    for (let n = 0; n < 20; n++) addSub('M31', n);
    const add = (time: string): void => {
      recordLibraryFile({ objectId: 'M31', folderName: 'M31', fileName: `Stacked_20_M31_10.0s_IRCUT_20260901-${time}.jpg`, role: 'stacked', captureDate: NIGHT, captureTime: time } as never);
    };
    add('230000');
    let pictures = 0;
    expect(await fileRowsRead(async () => { pictures = (await getAllLibraryImages()).total; })).toBeLessThan(10);
    expect(pictures).toBe(1);
    add('233000');
    expect((await getAllLibraryImages()).total).toBe(2);
  });

  it('does not look for pictures to solve again until a file changes', async () => {
    addSub('M31', 1);
    expect(await pendingFiles(40)).toEqual([]);
    const prepared = vi.spyOn(Object.getPrototypeOf(db.prepare('SELECT 1')) as { all: () => unknown[] }, 'all');
    expect(await pendingFiles(40)).toEqual([]);
    expect(prepared).not.toHaveBeenCalled();
    prepared.mockRestore();
    recordLibraryFile({ objectId: 'M31', folderName: 'M31', fileName: 'Stacked_1_M31.jpg', role: 'stacked' } as never);
    expect(await pendingFiles(40)).toEqual(['M31/Stacked_1_M31.jpg']);
  });

  it('visits every row exactly once in windows, either way round', async () => {
    for (let n = 0; n < 5; n++) addSub('M31', n);
    // Far enough apart to fall in different windows.
    const newest = db.prepare<[], { id: number }>('SELECT MAX(id) AS id FROM libraryFiles').get()!.id;
    db.prepare('UPDATE libraryFiles SET id = id + 6000 WHERE id = ?').run(newest);
    const ids = db.prepare<[], { id: number }>('SELECT id FROM libraryFiles ORDER BY id').all().map(r => r.id);
    const read = (order: 'ASC' | 'DESC') => (above: number, upTo: number) => db.prepare<[number, number], { id: number }>(
      `SELECT id FROM libraryFiles WHERE id > ? AND id <= ? ORDER BY id ${order}`).all(above, upTo).map(r => r.id);
    expect(await collectFromWindows(read('ASC'), 100, 'oldest')).toEqual(ids);
    expect(await collectFromWindows(read('DESC'), 100)).toEqual([...ids].reverse());
    expect(await collectFromWindows(read('DESC'), 2)).toEqual([...ids].reverse().slice(0, 2));
  });
});
