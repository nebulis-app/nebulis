import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import { randomUUID } from 'node:crypto';

const lock = vi.hoisted(() => ({ free: true, claims: 0 }));
const calls = vi.hoisted(() => ({ runImport: [] as unknown[][], syncObjectSubFrames: [] as unknown[][] }));

vi.mock('../../server/lib/library/import.js', async importOriginal => {
  const actual = await importOriginal<typeof import('../../server/lib/library/import.js')>();
  return {
    ...actual,
    claimImportLock: () => { lock.claims++; return lock.free; },
    runImport: async (...args: unknown[]) => { calls.runImport.push(args); },
    syncObjectSubFrames: async (...args: unknown[]) => { calls.syncObjectSubFrames.push(args); },
  };
});

import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { telescopeScopeRouter } from '../../server/routes/telescopeScope';
import { addSample, deleteSession, endSession, listSessions, sampleFrom, setSessionRun, startSession } from '../../server/lib/seestar/scopeLogStore';
import { objectIdForTarget, startObjectSync, withLibrary } from '../../server/lib/seestar/sessionLibrary';
import { refreshSessionLibraryFigures } from '../../server/lib/seestar/sessionFigures';
import db from '../../server/lib/db';
import { telemetryFixture } from './helpers/scopeTelemetryFixture';

let server: http.Server;
let baseUrl = '';
const scope = `sync-test-${randomUUID()}`;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  app.use((req, _res, next) => { (req as unknown as { userRole: string }).userRole = 'admin'; next(); });
  app.use('/telescopes/:id/scope', telescopeScopeRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterEach(() => {
  lock.free = true;
  lock.claims = 0;
  calls.runImport.length = 0;
  calls.syncObjectSubFrames.length = 0;
  for (const s of listSessions(scope, 1000)) deleteSession(scope, s.id);
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
});

function session(target: string | null, finished = true): string {
  const at = new Date();
  const id = startSession({ telescopeId: scope, night: '2026-11-13', reason: 'capture', target, at });
  addSample(id, sampleFrom(telemetryFixture(), at, null, null));
  if (finished) endSession(id, at);
  return id;
}

async function sync(sessionId: string, body: unknown = { includeSubFrames: false }) {
  const res = await fetch(`${baseUrl}/telescopes/${scope}/scope/log/${sessionId}/sync`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, json: await res.json() as { data?: { objectId: string }; error?: { code: string } } };
}

const settle = () => new Promise(resolve => setTimeout(resolve, 10));

describe('sync a session to the library: refusals', () => {
  it('refuses an unknown session', async () => {
    expect((await sync(randomUUID())).status).toBe(404);
    expect(calls.runImport).toHaveLength(0);
  });

  it('refuses a session that is still going', async () => {
    const res = await sync(session('M 81', false));
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe('SESSION_OPEN');
    expect(calls.runImport).toHaveLength(0);
  });

  it('refuses while another import holds the lock, and starts nothing', async () => {
    lock.free = false;
    const res = await sync(session('M 81'), { includeSubFrames: true });
    await settle();
    expect(res.status).toBe(409);
    expect(res.json.error?.code).toBe('IMPORT_BUSY');
    expect(calls.runImport).toHaveLength(0);
    expect(calls.syncObjectSubFrames).toHaveLength(0);
  });

  it('refuses a session with no target', async () => {
    const res = await sync(session(null));
    expect(res.status).toBe(422);
    expect(res.json.error?.code).toBe('NO_TARGET');
  });

  it('refuses a body without includeSubFrames', async () => {
    expect((await sync(session('M 81'), {})).status).toBe(422);
  });
});

describe('sync a session to the library', () => {
  it('syncs the whole object from the session\'s own telescope, without sub-frames when not asked', async () => {
    const res = await sync(session('M 81'));
    await settle();
    expect(res.status).toBe(200);
    expect(res.json.data?.objectId).toBe('M81');
    expect(calls.runImport).toEqual([['M81', undefined, { telescopeId: scope, manual: true }]]);
    expect(calls.syncObjectSubFrames).toHaveLength(0);
  });

  it('runs the sub-frame sync after, under the lock again, when asked', async () => {
    await sync(session('Lunar'), { includeSubFrames: true });
    await settle();
    expect(calls.runImport[0][0]).toBe('Moon');
    expect(calls.syncObjectSubFrames).toEqual([['Moon', { telescopeId: scope, manual: true }]]);
    expect(lock.claims).toBe(2);
  });

  it('skips the sub-frames when another import took the lock in between', async () => {
    let n = 0;
    const result = startObjectSync({ telescopeId: scope, objectId: 'M81', includeSubFrames: true }, {
      claim: () => ++n === 1,
      runImport: async () => {},
      syncSubFrames: async () => { throw new Error('must not run'); },
    });
    expect(result.started).toBe(true);
    await expect(result.done).resolves.toBeUndefined();
  });

  it('maps targets the way the importer does', () => {
    expect(objectIdForTarget('M 81')).toBe('M81');
    expect(objectIdForTarget('Lunar')).toBe('Moon');
    expect(objectIdForTarget('Jupiter')).toBe('Jupiter');
    // Common names the scope plan uses: the importer files these folders under their catalog ids.
    expect(objectIdForTarget('Spider Nebula')).toBe('IC417');
    expect(objectIdForTarget('Fish Head Nebula')).toBe('IC1795');
    expect(objectIdForTarget('Tadpoles Nebula')).toBe('IC410');
    expect(objectIdForTarget(null)).toBeNull();
    expect(objectIdForTarget('  ')).toBeNull();
  });

  it('adds the object, whether the library has it, and the picture address to a session', () => {
    const [s] = [session('M 81')].map(id => listSessions(scope).find(x => x.id === id)!);
    expect(withLibrary(s, id => id === 'M81')).toMatchObject({ objectId: 'M81', inLibrary: true, pictureUrl: null });
    expect(withLibrary({ ...s, picture: `${s.id}.jpg` }, () => false)).toMatchObject({
      inLibrary: false,
      pictureUrl: `/api/telescopes/${scope}/scope/log/${s.id}/picture.jpg`,
    });
  });
});

describe('whether a session has been synced since it began', () => {
  const start = '2026-11-14T03:00:00.000Z';
  const logged = () => { const id = session('M 81'); return listSessions(scope).find(x => x.id === id)!; };
  const end = '2026-11-14T04:00:00.000Z';
  const seen = (newest: string | null, has = true, endedAt: string | null = end) => {
    const s = { ...logged(), startedAt: start, endedAt };
    return withLibrary(s, () => has, () => newest).syncedSince;
  };
  it('needs a file that came in after the end, when the final picture exists', () => {
    expect(seen('2026-11-13T05:00:00.000Z')).toBe(false);
    expect(seen(null)).toBe(false);
    // A sync that ran while imaging copied an earlier picture, not the final one.
    expect(seen('2026-11-14T03:30:00.000Z')).toBe(false);
    expect(seen('2026-11-14T04:30:00.000Z')).toBe(true);
    expect(seen('2026-11-14T04:30:00.000Z', false)).toBe(false);
    expect(seen('2026-11-14T04:30:00.000Z', true, null)).toBe(false);
  });

  it('reads it from the library: this telescope or none, and not a file that is gone', async () => {
    const prefix = `M81/${scope}-sync/`;
    const add = (n: number, telescopeId: string | null, missingSince: string | null = null) => db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, telescopeId, missingSince, importedAt)
       VALUES ('M81', ?, 'a.fit', 'a.fit', 'stacked', ?, ?, '2999-01-01T00:00:00Z')`).run(`${prefix}${n}`, telescopeId, missingSince);
    const s = logged();
    const synced = () => withLibrary(s, () => true).syncedSince;
    try {
      add(1, 'another-scope');
      add(2, scope, '2026-11-21T00:00:00Z');
      expect(synced()).toBe(false);
      add(3, scope);
      expect(synced()).toBe(true);
    } finally { db.prepare('DELETE FROM libraryFiles WHERE relPath LIKE ?').run(`${prefix}%`); }
  });
});

describe('library figures on a session', () => {
  const rows = Array.from({ length: 12 }, (_, i) => ({
    captureDate: '2026-11-20', captureTime: `20${String(7 + i).padStart(2, '0')}08`, fileName: `Light_M81_30.0s_IRCUT_20261120-20${String(7 + i).padStart(2, '0')}08.fit`, exposureSec: 30,
  }));
  /** A plan session 20:05:47 to 20:30:33 local (Chicago, CST) on the 20th, which is UTC on the 21st. */
  function planSession(target: string | null = 'M 81'): string {
    const id = startSession({ telescopeId: scope, night: '2026-11-20', reason: 'plan', target, at: new Date('2026-11-21T02:05:47Z') });
    addSample(id, sampleFrom(telemetryFixture(), new Date('2026-11-21T02:05:47Z'), null, null));
    // A session ends at its last reading, so the last one is at the end.
    addSample(id, sampleFrom(telemetryFixture(), new Date('2026-11-21T02:30:33Z'), null, null));
    endSession(id, new Date('2026-11-21T02:30:33Z'));
    return id;
  }
  const get = (id: string) => listSessions(scope).find(x => x.id === id)!;
  const chicago = { timeZone: () => 'America/Chicago' };

  it('saves the frames and exposure the library holds inside the session, for a session with none of its own', () => {
    const seen: unknown[][] = [];
    const id = planSession();
    expect(refreshSessionLibraryFigures({ sessionId: id }, { ...chicago, subFrames: (...args) => { seen.push(args); return rows; } })).toEqual({ checked: 1, changed: 1 });
    expect(seen).toEqual([['M81', ['2026-11-19', '2026-11-20'], scope]]);
    // The page reads what was saved and searches nothing.
    expect(withLibrary(get(id), () => true)).toMatchObject({ objectId: 'M81', libraryFrames: 12, libraryExposureS: 30 });
  });

  it('does nothing for a session that is already up to date, and updates it when the library gains or loses frames', () => {
    const id = planSession();
    const lookups = (found: typeof rows) => ({ ...chicago, subFrames: () => found });
    expect(refreshSessionLibraryFigures({ sessionId: id }, lookups(rows)).changed).toBe(1);
    expect(refreshSessionLibraryFigures({ sessionId: id }, lookups(rows)).changed).toBe(0);
    expect(refreshSessionLibraryFigures({ sessionId: id }, lookups(rows.slice(0, 5))).changed).toBe(1);
    expect(get(id)).toMatchObject({ libraryFrames: 5 });
    expect(refreshSessionLibraryFigures({ sessionId: id }, lookups([])).changed).toBe(1);
    expect(get(id)).toMatchObject({ libraryFrames: null, libraryExposureS: null });
  });

  it('limits a run to the objects an import touched, and covers every session when none are named', () => {
    const m81 = planSession('M 81');
    const m82 = planSession('M 82');
    const lookups = { ...chicago, subFrames: () => rows };
    refreshSessionLibraryFigures({ objectIds: ['M82'] }, lookups);
    expect(get(m81).libraryFrames).toBeNull();
    expect(get(m82).libraryFrames).toBe(12);
    refreshSessionLibraryFigures({}, lookups);
    expect(get(m81).libraryFrames).toBe(12);
  });

  describe('with the real library query', () => {
    const prefix = `M81/${scope}/`;
    const insert = (n: number, over: Partial<Record<string, unknown>>) => db.prepare(
      `INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, telescopeId, sourceId, missingSince, importedAt)
       VALUES (@objectId, @relPath, @fileName, @fileName, @role, @captureDate, @captureTime, @telescopeId, @sourceId, @missingSince, '2026-11-21T00:00:00Z')`,
    ).run({ objectId: 'M81', relPath: `${prefix}${n}.fit`, fileName: `Light_M81_30.0s_IRCUT_${n}.fit`, role: 'sub', captureDate: '2026-11-20', captureTime: '231200', telescopeId: scope, sourceId: null, missingSince: null, ...over });
    afterEach(() => { db.prepare('DELETE FROM libraryFiles WHERE relPath LIKE ?').run(`${prefix}%`); });

    it('counts this telescope\'s present sub-frames of the object, linked ones included, and nothing else', () => {
      // A session 23:11:15 to 00:59:54 local (CST) across midnight.
      const id = startSession({ telescopeId: scope, night: '2026-11-20', reason: 'plan', target: 'M 81', at: new Date('2026-11-21T05:11:15Z') });
      addSample(id, sampleFrom(telemetryFixture(), new Date('2026-11-21T05:11:15Z'), null, null));
      addSample(id, sampleFrom(telemetryFixture(), new Date('2026-11-21T06:59:54Z'), null, null));
      endSession(id, new Date('2026-11-21T06:59:54Z'));
      insert(1, {});                                                   // managed, evening of the 20th: counted
      insert(2, { captureDate: '2026-11-21', captureTime: '000030' }); // managed, after midnight: counted
      insert(3, { captureDate: '2026-11-21', captureTime: '003000', telescopeId: null, sourceId: 'src1' }); // linked, raw date after midnight: counted
      insert(4, { role: 'stacked' });                                  // not a sub-frame
      insert(5, { missingSince: '2026-11-21T01:00:00Z' });             // gone from disk
      insert(6, { objectId: 'M82' });                                  // another object
      insert(7, { telescopeId: 'someone-elses-scope' });               // another telescope
      insert(8, { captureTime: '180000' });                            // outside the window
      insert(9, { captureDate: '2026-11-21', captureTime: '004500', telescopeId: null, sourceId: 'src1' }); // linked, raw date after midnight: counted
      refreshSessionLibraryFigures({ sessionId: id }, chicago);
      expect(get(id)).toMatchObject({ libraryFrames: 4, libraryExposureS: 30 });
    });
  });

  it('leaves a session that has its own figures alone, and does not even look', () => {
    const id = planSession();
    setSessionRun(id, { exposureS: 30, stacked: 40, dropped: 1 });
    expect(refreshSessionLibraryFigures({ sessionId: id }, { ...chicago, subFrames: () => { throw new Error('must not look'); } })).toEqual({ checked: 0, changed: 0 });
    expect(get(id)).toMatchObject({ libraryFrames: null, libraryExposureS: null });
  });

  it('says nothing for a session with no object, one still running, or an object with no frames in the window', () => {
    const never = { ...chicago, subFrames: () => { throw new Error('must not look'); } };
    const noTarget = planSession(null);
    const running = startSession({ telescopeId: scope, night: '2026-11-20', reason: 'plan', target: 'M 81', at: new Date('2026-11-21T02:05:47Z') });
    refreshSessionLibraryFigures({ sessionId: noTarget }, never);
    refreshSessionLibraryFigures({ sessionId: running }, never);
    expect(get(noTarget)).toMatchObject({ libraryFrames: null });
    expect(get(running)).toMatchObject({ libraryFrames: null });
    const empty = planSession();
    refreshSessionLibraryFigures({ sessionId: empty }, { ...chicago, subFrames: () => [] });
    expect(get(empty)).toMatchObject({ libraryFrames: null, libraryExposureS: null });
  });
});

describe('session picture route', () => {
  it('answers 404 for a session with no picture and for a traversal id', async () => {
    const id = session('M 81');
    expect((await fetch(`${baseUrl}/telescopes/${scope}/scope/log/${id}/picture.jpg`)).status).toBe(404);
    expect((await fetch(`${baseUrl}/telescopes/${scope}/scope/log/..%2F..%2Fnebulis.db/picture.jpg`)).status).toBe(404);
  });
});
