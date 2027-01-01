import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import { spawnSync } from 'child_process';
import type { AddressInfo } from 'net';
import express from 'express';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _root = _path.join(process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-pixinsight-contract-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import { LIBRARY_DIR } from '../../server/lib/paths';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { metaRouter } from '../../server/routes/meta';
import { authRouter } from '../../server/routes/auth';
import { uploadsRouter } from '../../server/routes/uploads';
import { telescopesRouter } from '../../server/routes/telescopes';
import { sitesRouter } from '../../server/routes/sites';
import { createProfile } from '../../server/lib/telescopes';
import { addTransport } from '../../server/lib/telescopeTransports';
import { createSite, setActiveSite } from '../../server/lib/observingSites';
import { registerUser, createApiKeyForUser } from '../../server/lib/auth';
import { stmts } from '../../server/lib/library/objects';
import { getArchiveDir } from '../../server/lib/library/archiveFolders';
import { commitSource } from '../../server/lib/library/librarySources';
import db from '../../server/lib/db';
import { CONNECTOR_SOURCE, CORE_SOURCE, evalPjsr, loadConnector } from './helpers/pixinsightScript';
import { stubFits } from './helpers/fitsBytes';

// The server's per-minute limits are not what this file checks, and the many calls of its script runs would reach
// the tightest one (30 a minute). The connector's answer to a 429 is tested in pixinsightCore.test.ts.
vi.mock('../../server/middleware/rateLimit', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../../server/middleware/rateLimit')>();
  const pass = (_req: unknown, _res: unknown, next: () => void) => next();
  return { ...actual, apiRateLimiter: pass, burstyRateLimiter: pass, strictRateLimiter: pass };
});

/**
 * The PixInsight connector (server/assets/pixinsight/NebulisCore.js, which holds the API client, and
 * NebulisConnector.js, the dialog) is written in PJSR and
 * cannot run in CI, so this file is what keeps it honest. It does two things:
 *
 *   1. Pins the exact list of server endpoints the script calls. Add a call to the script and this
 *      fails until the endpoint is listed (and covered) here.
 *   2. Calls each of those endpoints on the real router and checks every response field the script
 *      reads. Rename or reshape one and this fails: update the connector in the same commit.
 */

const SCRIPT = CONNECTOR_SOURCE;

let server: http.Server;
let baseUrl: string;

beforeAll(async () => {
  const app = express();
  app.use(express.json());
  app.use(apiEnvelope);
  // Uploading project files is admin-only (as in the web app); auth itself is covered by apiKeys.test.ts.
  app.use((req, _res, next) => { req.userRole = 'admin'; next(); });
  app.use('/api/v1/library', libraryRouter);
  app.use('/api/v1/meta', metaRouter);
  app.use('/api/v1/auth', authRouter);
  app.use('/api/v1/uploads', uploadsRouter);
  app.use('/api/v1/telescopes', telescopesRouter);
  app.use('/api/v1/sites', sitesRouter);
  server = http.createServer(app);
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;

  // One object, one night, two sub-frames, plus bias and flat bundles in the calibration archive.
  const id = 'M31';
  fs.mkdirSync(path.join(LIBRARY_DIR, id), { recursive: true });
  for (const n of [1, 2]) {
    fs.writeFileSync(path.join(LIBRARY_DIR, id, `sub_0000${n}_M31_10.0s_LP_20241008-22000${n}.fit`), stubFits('fits'));
  }
  stmts.upsertObject.run(id, id, 2, new Date().toISOString(), 0, null,
    id, 'Andromeda Galaxy', 'Galaxy', 'Andromeda', '', null, null, null, null);
  stmts.addSession.run(id, '2024-10-08');

  // A DWARF 3 night as its RAW TELE folder names the sub-frames: `60s60` is 60 s at gain 60 (#115).
  const dwarf = 'M76';
  fs.mkdirSync(path.join(LIBRARY_DIR, dwarf), { recursive: true });
  fs.writeFileSync(path.join(LIBRARY_DIR, dwarf, 'M 76_60s60_Astro_20261103-210052583_18C.fits'), stubFits('fits-a'));
  fs.writeFileSync(path.join(LIBRARY_DIR, dwarf, 'M 76_60s60_Astro_20261103-210152583_18C.fits'), stubFits('fits-b'));
  fs.writeFileSync(path.join(LIBRARY_DIR, dwarf, 'M 76_120s60_VIS_20261103-211052583_18C.fits'), stubFits('fits-vis'));
  stmts.upsertObject.run(dwarf, dwarf, 3, new Date().toISOString(), 0, null,
    dwarf, 'Little Dumbbell Nebula', 'Planetary Nebula', 'Perseus', '', null, null, null, null);
  stmts.addSession.run(dwarf, '2026-11-03');

  const biasDir = path.join(getArchiveDir(null), 'Bias', 'G100_TECm8');
  fs.mkdirSync(biasDir, { recursive: true });
  fs.writeFileSync(path.join(biasDir, 'Bias_5.0s_Bin1_Dark_gain100_20260815-193219_2deg_-8.0C_0001.fit'), stubFits('frame-bytes'));
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const loadScript = loadConnector;

type Env = { ok: boolean; data: any; error?: { code: string; message: string } }; // eslint-disable-line @typescript-eslint/no-explicit-any
async function api(method: string, p: string, body?: unknown): Promise<{ status: number; body: Env }> {
  const res = await fetch(`${baseUrl}/api/v1${p}`, {
    method,
    headers: { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  return { status: res.status, body: await res.json() as Env };
}

describe('connector → server contract: endpoint list', () => {
  // Every `/api/v1/...` path string literal in the script, trailing id/query parts stripped.
  const found = [...new Set([...SCRIPT.matchAll(/"(\/api\/v1\/[^"]*)"/g)].map(m => m[1].replace(/\?.*$/, '')))].sort();

  it('calls exactly these endpoints, no more', () => {
    expect(found).toEqual([
      '/api/v1/library/calibrations',
      '/api/v1/library/calibrations/attachments',
      '/api/v1/library/calibrations/download/link',
      '/api/v1/library/calibrations/download/...', // comment text describing the link's url
      '/api/v1/library/download/objects/',
      '/api/v1/library/download/status/',
      '/api/v1/library/download/tmp/',
      '/api/v1/library/file',
      '/api/v1/library/frame-analysis/review',
      '/api/v1/library/objects',
      '/api/v1/library/objects/',
      '/api/v1/auth/me',
      '/api/v1/meta/version',
      '/api/v1/sites/active',
      '/api/v1/telescopes',
      '/api/v1/uploads',
      '/api/v1/uploads/',
    ].sort());
  });

  it('only builds object sub-paths the server has (sessions, files, thumbnail, project-archives, subframes)', () => {
    const subs = [...SCRIPT.matchAll(/"\/api\/v1\/library\/(?:objects|download\/objects)\/" \+ [^;]*?\+ "(\/[a-z/-]+)"/g)].map(m => m[1]);
    expect(new Set(subs)).toEqual(new Set(['/sessions', '/files', '/thumbnail', '/project-archives', '/subframes', '/subframes/list', '/stacking-export/plan',
      '/processing-runs', '/processed-images', '/processed-images/', '/processing-status', '/sessions/', '/integration/snr']));
    // `/processed-images/` + id: setNotes, the notes of one published picture.
    expect(SCRIPT).toContain('"/processed-images/" +\n');
    // `/sessions/` + date + `/processed-images`: the per-night upload.
    expect(SCRIPT).toContain('"/sessions/" + encodeURIComponent(date) + "/processed-images"');
  });

  it('sends text fields as text: a title starting with @ is never read as a file', () => {
    expect(SCRIPT).toContain('args.push("--form-string", key + "=" + fields[key])');
    expect(SCRIPT).not.toMatch(/"-F", "(title|runId|software)=/);
  });

  it('does not put the API key on the command line or send passwords', () => {
    expect(SCRIPT).not.toMatch(/"X-API-Key: " \+ [^;]*\bcurlArgs/);
    expect(SCRIPT).not.toContain('/auth/login');
    expect(SCRIPT).toContain('"@" + headerFile');
  });
});

describe('connector → server contract: response shapes', () => {
  it('GET /meta/version → { version }', async () => {
    const { status, body } = await api('GET', '/meta/version');
    expect(status).toBe(200);
    expect(typeof body.data.version).toBe('string');
  });

  it('GET /library/objects → array of objects with id, name, folderName', async () => {
    const { body } = await api('GET', '/library/objects');
    expect(Array.isArray(body.data)).toBe(true);
    const m31 = body.data.find((o: { id: string }) => o.id === 'M31');
    expect(m31).toMatchObject({ id: 'M31' });
    expect(typeof m31.name).toBe('string');
    expect(typeof m31.folderName).toBe('string');
    expect(m31.sessionCount === undefined || typeof m31.sessionCount === 'number').toBe(true);
  });

  it('GET /library/objects/:id/sessions → array with date', async () => {
    const { body } = await api('GET', '/library/objects/M31/sessions');
    expect(Array.isArray(body.data)).toBe(true);
    const night = body.data.find((s: { date: string }) => s.date === '2024-10-08');
    expect(night).toMatchObject({ date: '2024-10-08' });
    // The calibration matcher builds one light spec per filter × exposure from these.
    expect(night.filters).toEqual(['LP']);
    expect(night.exposures).toEqual([10]);
    expect(night.subFrameCount).toBe(2);
  });

  it('GET /library/objects/:id/sessions → the filters and exposures of a DWARF night, which the session tree shows', async () => {
    const { body } = await api('GET', '/library/objects/M76/sessions');
    const night = body.data.find((s: { date: string }) => s.date === '2026-11-03');
    expect(night.filters).toEqual(['Astro', 'VIS']);
    expect(night.exposures).toEqual([60, 120]);
    // What the script puts in the "Filter & Exposure" column.
    expect(loadScript().sessionFilterText(night)).toBe('Astro, VIS (60s, 120s)');
  });

  it('GET /library/objects/:id/files answers (the script treats a failure as "no files")', async () => {
    const { status } = await api('GET', '/library/objects/M31/files');
    expect(status).toBe(200);
  });

  it('GET /library/calibrations → { groups[] } with the per-bundle fields the script flattens', async () => {
    const { body } = await api('GET', '/library/calibrations');
    expect(Array.isArray(body.data.groups)).toBe(true);
    const bias = body.data.groups.find((g: { type: string }) => g.type === 'bias');
    expect(bias).toMatchObject({ type: 'bias' });
    for (const k of ['type', 'typeLabel', 'scopeLabel', 'folderName']) expect(typeof bias[k]).toBe('string');
    expect(bias.scope === null || typeof bias.scope === 'string').toBe(true);
    expect(Array.isArray(bias.settingsGroups)).toBe(true);
    const set = bias.settingsGroups[0];
    expect(typeof set.key).toBe('string');
    expect(typeof set.exposureSec).toBe('number');
    expect(set.binning === undefined || set.binning === null || ['string', 'number'].includes(typeof set.binning)).toBe(true);
    expect(typeof set.fileCount).toBe('number');
    expect(typeof set.isExpired).toBe('boolean');
    expect(Array.isArray(set.files)).toBe(true);
    expect(typeof set.files[0].name).toBe('string');
    expect(typeof set.files[0].size).toBe('number');
    expect(Array.isArray(set.attachments) || set.attachments === undefined).toBe(true);
  });

  it('GET /library/calibrations/attachments?objectId= → { attachments[] }', async () => {
    const { body } = await api('GET', '/library/calibrations/attachments?objectId=M31');
    expect(Array.isArray(body.data.attachments)).toBe(true);
  });

  it('POST /library/calibrations/download/link → { url, filename } for a real bundle', async () => {
    const lib = (await api('GET', '/library/calibrations')).body.data.groups.find((g: { type: string }) => g.type === 'bias');
    const { status, body } = await api('POST', '/library/calibrations/download/link', {
      scope: lib.scope, folderName: lib.folderName, key: lib.settingsGroups[0].key,
    });
    expect(status).toBe(200);
    expect(body.data.url).toMatch(/^\/api\/v1\/library\/calibrations\/download\//);
    expect(body.data.filename).toMatch(/\.zip$/);
  });

  it('sub-frame zip: POST …/subframes → { jobId }, GET /download/status/:id → done + token, GET /download/tmp/:token → zip', async () => {
    const start = await api('POST', '/library/download/objects/M31/subframes', { dates: ['2024-10-08'], includeVariants: true });
    expect(start.status).toBe(200);
    expect(typeof start.body.data.jobId).toBe('string');

    let token: string | undefined;
    for (let i = 0; i < 50 && !token; i++) {
      const st = await api('GET', `/library/download/status/${start.body.data.jobId}`);
      expect(['running', 'done']).toContain(st.body.data.status);
      if (st.body.data.status === 'done') token = st.body.data.token;
      else await new Promise(r => setTimeout(r, 50));
    }
    expect(typeof token).toBe('string');

    const zip = await fetch(`${baseUrl}/api/v1/library/download/tmp/${token}`);
    expect(zip.status).toBe(200);
    const bytes = Buffer.from(await zip.arrayBuffer());
    expect(bytes.subarray(0, 2).toString()).toBe('PK');
  });

  it('sub-frame list: POST …/subframes/list → { files[] } with path, name, night, filter and size', async () => {
    const { status, body } = await api('POST', '/library/download/objects/M76/subframes/list', { dates: ['2026-11-03'], includeVariants: true });
    expect(status).toBe(200);
    expect(body.data.files).toHaveLength(3);
    for (const f of body.data.files) {
      expect(typeof f.path).toBe('string');
      expect(typeof f.name).toBe('string');
      expect(f.night).toBe('2026-11-03');
      expect(typeof f.size).toBe('number');
    }
    expect(body.data.totalBytes).toBe(body.data.files.reduce((n: number, f: { size: number }) => n + f.size, 0));

    // One rig: asked to split by rig, the list stays one tree (no `rig`).
    const byRig = await api('POST', '/library/download/objects/M76/subframes/list', { dates: ['2026-11-03'], includeVariants: true, byRig: true });
    expect(byRig.status).toBe(200);
    expect(byRig.body.data.files.map((f: { name: string }) => f.name)).toEqual(body.data.files.map((f: { name: string }) => f.name));
    expect(byRig.body.data.files.some((f: { rig?: string }) => 'rig' in f)).toBe(false);

    // Every listed path is one GET /library/file serves, byte for byte, and in parts (resume).
    const first = body.data.files.find((f: { name: string }) => f.name.includes('210052583'));
    const whole = await fetch(`${baseUrl}/api/v1/library/file?path=${encodeURIComponent(first.path)}`);
    expect(whole.status).toBe(200);
    expect(await whole.text()).toBe(stubFits('fits-a').toString());
    const rest = await fetch(`${baseUrl}/api/v1/library/file?path=${encodeURIComponent(first.path)}`, { headers: { Range: `bytes=${stubFits('fits-a').length - 2}-` } });
    expect(rest.status).toBe(206);
    expect(await rest.text()).toBe('-a');
  });

  // The connector reads this to say "nothing matches" rather than "could not count" (estimateDownload).
  it('sub-frame list: nothing matching answers 404 NO_FILES, not an empty list', async () => {
    const { status, body } = await api('POST', '/library/download/objects/M76/subframes/list', { dates: ['2026-11-03'], filters: ['SII'], includeVariants: true });
    expect(status).toBe(404);
    expect(body.error?.code).toBe('NO_FILES');
    expect(body.error?.message).not.toContain('no longer on disk');
  });

  it('sub-frame list: the filters the connector ticks narrow the list, as they do the zip', async () => {
    const { body } = await api('POST', '/library/download/objects/M76/subframes/list', { dates: ['2026-11-03'], filters: ['VIS'], keptOnly: true, includeVariants: true });
    expect(body.data.files.map((f: { name: string; filter: string }) => [f.name, f.filter]))
      .toEqual([['M 76_120s60_VIS_20261103-211052583_18C.fits', 'VIS']]);
    const none = await api('POST', '/library/download/objects/M76/subframes/list', { dates: ['2026-11-03'], filters: ['Ha'] });
    expect(none.status).toBe(404);
    expect(none.body.error?.code).toBe('NO_FILES');
  });

  it('sub-frame list: a filter is found by the name its files carry or by the plan\'s canonical name, and each file says the latter', async () => {
    const pick = { dates: ['2026-11-03'], keptOnly: true, includeVariants: true };
    const plain = await api('POST', '/library/download/objects/M76/subframes/list', { ...pick, filters: ['VIS'] });
    expect(plain.body.data.files.map((f: { filter: string; planFilter: string }) => [f.filter, f.planFilter])).toEqual([['VIS', 'VIS']]);

    // With VIS aliased to L, the stacking plan groups these frames under L: asking for either name finds them.
    db.prepare('INSERT OR REPLACE INTO filterAliases (alias, canonical) VALUES (?, ?)').run('vis', 'L');
    try {
      for (const name of ['VIS', 'L']) {
        const { status, body } = await api('POST', '/library/download/objects/M76/subframes/list', { ...pick, filters: [name] });
        expect(status, name).toBe(200);
        expect(body.data.files.map((f: { filter: string; planFilter: string }) => [f.filter, f.planFilter]), name).toEqual([['VIS', 'L']]);
      }
    } finally {
      db.prepare('DELETE FROM filterAliases WHERE alias = ?').run('vis');
    }
  });

  it('sub-frame list: a linked file the index lists but the disk no longer has is left out and reported apart', async () => {
    // A linked folder is only read again when it is rescanned: until then the index keeps listing what was deleted.
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'neb-linked-'));
    const folder = path.join(root, 'M 31 - Andromeda');
    fs.mkdirSync(folder, { recursive: true });
    const names = [1, 2, 3].map(n => `Light_M 31_10.0s_IRCUT_20260101-20000${n}.fit`);
    for (const n of names) fs.writeFileSync(path.join(folder, n), stubFits('fits'));
    await commitSource(root, { importJpg: true, importFits: true, importSubFrames: true }, { label: 'linked' });
    const objectId = (db.prepare('SELECT DISTINCT objectId FROM libraryFiles WHERE sourceId IS NOT NULL').get() as { objectId: string }).objectId;
    const night = (await api('GET', `/library/objects/${encodeURIComponent(objectId)}/sessions`)).body.data[0].date as string;
    fs.rmSync(path.join(folder, names[1]!));

    const { status, body } = await api('POST', `/library/download/objects/${encodeURIComponent(objectId)}/subframes/list`, { dates: [night] });
    expect(status).toBe(200);
    expect(body.data.files.map((f: { name: string }) => f.name).sort()).toEqual([names[0], names[2]]);
    expect(body.data.missing).toEqual([expect.objectContaining({ name: names[1], night })]);

    // All gone: nothing to send, and the answer says why.
    for (const n of [names[0], names[2]]) fs.rmSync(path.join(folder, n!));
    const none = await api('POST', `/library/download/objects/${encodeURIComponent(objectId)}/subframes/list`, { dates: [night] });
    expect(none.status).toBe(404);
    expect(none.body.error?.message).toMatch(/no longer on disk/);
  });

  it('POST /library/objects/:id/stacking-export/plan → groups with the calibration sets the connector downloads', async () => {
    const { status, body } = await api('POST', '/library/objects/M76/stacking-export/plan', { dates: ['2026-11-03'], includeNotKept: false });
    expect(status).toBe(200);
    expect(Array.isArray(body.data.groups)).toBe(true);
    expect(body.data.groups.length).toBeGreaterThan(0);
    for (const g of body.data.groups) {
      expect(g.night).toBe('2026-11-03');
      expect(g.filter === null || typeof g.filter === 'string').toBe(true);
      expect(typeof g.precalibrated).toBe('boolean');
      expect(Array.isArray(g.issues)).toBe(true);
      for (const t of ['dark', 'flat', 'flatDark', 'bias']) {
        const c = g[t];
        if (c === null) continue;
        for (const k of ['name', 'folderName', 'key']) expect(typeof c[k]).toBe('string');
        expect(c.scope === null || typeof c.scope === 'string').toBe(true);
        expect(typeof c.fileCount).toBe('number');
      }
      for (const i of g.issues) {
        expect(typeof i.code).toBe('string');
        expect(['error', 'warning']).toContain(i.severity);
      }
    }
    // The script turns it into sets to fetch and problems to report without tripping on a real plan.
    const match = loadScript().calibrationBundlesFor(body.data, []);
    expect(match.groups).toBe(body.data.groups.length);
    expect(match.problems.every((p: { text: string }) => p.text.startsWith('2026-11-03 / '))).toBe(true);
  });

  it('a set the plan matches is found in GET /library/calibrations by scope, folder and key (to tick it there)', async () => {
    const m = loadScript();
    const plan = (await api('POST', '/library/objects/M31/stacking-export/plan', { dates: ['2024-10-08'] })).body.data;
    const matched = m.calibrationBundlesFor(plan, []).bundles;
    expect(matched.length).toBeGreaterThan(0);
    const library = (await api('GET', '/library/calibrations')).body.data.groups.flatMap(
      (g: { scope: string | null; folderName: string; settingsGroups: { key: string }[] }) =>
        g.settingsGroups.map(sg => m.calibrationSetId({ scope: g.scope, folderName: g.folderName, key: sg.key })));
    for (const b of matched) expect(library).toContain(m.calibrationSetId(b));
  });

  it('Publish: POST …/processing-runs → { id }, then POST …/sessions/:date/processed-images (multipart "image", title, runId)', async () => {
    const run = await api('POST', '/library/objects/M31/processing-runs', { dates: ['2024-10-08', '2024-10-09'], title: 'M31 HaRGB', software: 'PixInsight' });
    expect(run.status).toBe(200);
    expect(typeof run.body.data.id).toBe('string');

    const form = new FormData();
    form.append('image', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])]), 'M31_final_1.jpg');
    form.append('title', 'M31 HaRGB');
    form.append('runId', run.body.data.id);
    const res = await fetch(`${baseUrl}/api/v1/library/objects/M31/sessions/2024-10-09/processed-images`, { method: 'POST', body: form });
    expect(res.status).toBe(200);
    const listed = (await api('GET', '/library/objects/M31/processed-images')).body.data as { title: string }[];
    expect(listed.map(p => p.title)).toContain('M31 HaRGB');
  });

  it('Publish with no night: POST …/processed-images on the object', async () => {
    const form = new FormData();
    form.append('image', new Blob([Buffer.from([0xff, 0xd8, 0xff, 0xd9])]), 'M31_final_2.jpg');
    form.append('title', 'Object only');
    const res = await fetch(`${baseUrl}/api/v1/library/objects/M31/processed-images`, { method: 'POST', body: form });
    expect(res.status).toBe(200);
  });

  it('Publish → mark Processed: PUT …/processing-status { status } → { processingStatus }', async () => {
    const res = await fetch(`${baseUrl}/api/v1/library/objects/M31/processing-status`, {
      method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: 'processed' }),
    });
    const body = await res.json() as Env;
    expect(res.status).toBe(200);
    expect(body.data.processingStatus).toBe('processed');
    const m31 = (await api('GET', '/library/objects')).body.data.find((o: { id: string }) => o.id === 'M31');
    expect(m31.processingStatus).toBe('processed');
  });

  it('GET /library/objects/:id/project-archives → array (the Project Sync list)', async () => {
    const { body } = await api('GET', '/library/objects/M31/project-archives');
    expect(Array.isArray(body.data)).toBe(true);
  });

  it('POST /library/objects/:id/project-archives (multipart "archive") → record with originalName/size/uploadedAt', async () => {
    const form = new FormData();
    form.append('archive', new Blob(['<xpsm/>']), 'icons.xpsm');
    form.append('software', 'PixInsight');
    form.append('title', 'icons.xpsm');
    const res = await fetch(`${baseUrl}/api/v1/library/objects/M31/project-archives`, { method: 'POST', body: form });
    const body = await res.json() as Env;
    expect(res.status).toBe(200);
    expect(body.data.originalName).toBe('icons.xpsm');
    expect(typeof body.data.size).toBe('number');
    expect(typeof body.data.uploadedAt).toBe('string');

    const list = (await api('GET', '/library/objects/M31/project-archives')).body.data;
    expect(list.map((r: { originalName: string }) => r.originalName)).toContain('icons.xpsm');
  });

  it('an upload of an unsupported type is refused, not stored', async () => {
    const form = new FormData();
    form.append('archive', new Blob(['x']), 'virus.exe');
    const res = await fetch(`${baseUrl}/api/v1/library/objects/M31/project-archives`, { method: 'POST', body: form });
    expect(res.status).toBe(400);
  });
});

describe('connector script: what stays selected after the library reloads', () => {
  const objects = [{ id: 'NGC1499', name: 'California Nebula' }, { id: 'NGC6992', name: 'Eastern Veil' }];

  it('keeps the object on a refresh of the same server that still has it', () => {
    const m = loadScript();
    expect(m.keepSelection(objects[1], 'http://a|k', 'http://a|k', objects)).toBe(true);
  });

  it('drops it when the server or key changed, even if the new one has an object with the same id', () => {
    const m = loadScript();
    expect(m.keepSelection(objects[1], 'http://a|k', 'http://b|k', objects)).toBe(false);
    expect(m.keepSelection(objects[1], 'http://a|k', 'http://a|other', objects)).toBe(false);
  });

  it('drops it when the library no longer has it', () => {
    const m = loadScript();
    expect(m.keepSelection({ id: 'NGC7000', name: 'North America' }, 'http://a|k', 'http://a|k', objects)).toBe(false);
    expect(m.keepSelection(null, 'http://a|k', 'http://a|k', objects)).toBe(false);
  });

  it('caches thumbnails per server', () => {
    const m = loadScript();
    expect(m.thumbnailCacheName('http://a:3000', objects[0])).not.toBe(m.thumbnailCacheName('http://b:3000', objects[0]));
    expect(m.thumbnailCacheName('http://a:3000', objects[0])).toMatch(/^neb_thumb_[A-Za-z0-9_-]+\.jpg$/);
  });

  it('names the object folder from its name, as the download does', () => {
    const m = loadScript();
    expect(m.objectFolderName({ id: 'NGC1499', name: 'California Nebula', folderName: 'NGC1499' })).toBe('California_Nebula');
    expect(m.objectFolderName({ id: 'NGC1499' })).toBe('NGC1499');
  });
});

describe('connector script: loads outside PixInsight and parses real server responses', () => {

  it('exports its classes', () => {
    const m = loadScript();
    for (const name of ['NebulisSettings', 'NebulisClient']) expect(typeof m[name]).toBe('function');
  });

  it('parseApiText unwraps a success envelope the way the server sends it', async () => {
    const m = loadScript();
    const client = new m.NebulisClient(new m.NebulisSettings());
    const raw = await (await fetch(`${baseUrl}/api/v1/meta/version`)).text();
    const parsed = client.parseApiText(raw);
    expect(parsed.ok).toBe(true);
    expect(typeof parsed.data.version).toBe('string');
  });

  it('parseApiText surfaces the server\'s error message from a real error envelope', async () => {
    const m = loadScript();
    const client = new m.NebulisClient(new m.NebulisSettings());
    const raw = await (await fetch(`${baseUrl}/api/v1/library/calibrations/attachments`)).text();
    const parsed = client.parseApiText(raw);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toMatch(/objectId/);
  });

  it('parseApiText explains a web page answer (the repository URL typed as the server address)', async () => {
    const m = loadScript();
    const client = new m.NebulisClient(new m.NebulisSettings());
    const html = '<!DOCTYPE html>\n<html lang="en"><head><title>Error</title></head><body><pre>Cannot GET /plugins/pixinsight/api/v1/meta/version</pre></body></html>';
    const parsed = client.parseApiText(html);
    expect(parsed.ok).toBe(false);
    expect(parsed.error).toMatch(/only the server's address/);
  });

  it('parseApiText flags auth failures as 401 and survives a non-JSON body', () => {
    const m = loadScript();
    const client = new m.NebulisClient(new m.NebulisSettings());
    expect(client.parseApiText(JSON.stringify({ ok: false, error: { code: 'UNAUTHORIZED', message: 'Sign in' } })).statusCode).toBe(401);
    expect(client.parseApiText('<html>502 Bad Gateway</html>').ok).toBe(false);
  });
});

describe('connector script: choosing and placing sub-frames', () => {
  it('shows every filter and exposure of a night, and still reads the older single-value fields', () => {
    const m = loadScript();
    expect(m.sessionFilterText({ filters: ['HO'], exposures: [60] })).toBe('HO (60s)');
    expect(m.sessionFilterText({ filters: [], exposures: [] })).toBe('No filter');
    expect(m.sessionFilterText({ filter: 'L', exposureSec: 300 })).toBe('L (300s)');
  });

  it('finds an object by its catalog id, an alias or a nickname, whatever the spacing and case', () => {
    const m = loadScript();
    const crescent = { id: 'NGC6888', catalogId: 'NGC6888', folderName: 'NGC6888', name: 'Crescent Nebula',
      constellation: 'Cygnus', type: 'Emission Nebula', aliases: ['Sh2-105', 'LBN 203'], nicknames: ['Crescent'] };
    for (const term of ['NGC6888', 'ngc 6888', 'NGC-6888', '6888', 'Crescent', 'sh2 105', 'LBN203', 'cygnus', '', '  ']) {
      expect(m.objectMatchesSearch(crescent, term)).toBe(true);
    }
    expect(m.objectMatchesSearch(crescent, 'M31')).toBe(false);
    expect(m.objectMatchesSearch({ id: 'M31' }, 'm 31')).toBe(true);
  });

  it('offers each filter of the ticked nights once', () => {
    const m = loadScript();
    expect(m.filtersOfSessions([{ filters: ['VIS', 'Astro'] }, { filters: ['Astro', 'HO'] }, {}])).toEqual(['Astro', 'HO', 'VIS']);
  });

  it('puts a file under <lights>/<night>/<filter>/ with names safe on Windows', () => {
    const m = loadScript();
    expect(m.subframeLocalPath('/w/lights', { night: '2026-11-03', filter: 'HO', name: 'M 76_60s60_x.fits' }))
      .toBe('/w/lights/2026-11-03/HO/M 76_60s60_x.fits');
    expect(m.subframeLocalPath('/w/lights', { night: '2026-11-03', filter: null, name: 'a:b.fits' }))
      .toBe('/w/lights/2026-11-03/No filter/a_b.fits');
    expect(m.subframeLocalPath('/w', { night: '2026-11-03', filter: '../x', name: '../../evil.fits' }))
      .toBe('/w/2026-11-03/__x/__.._evil.fits');
  });

  it('tells the nights already downloaded: every sub-frame there at the same size', () => {
    const m = loadScript();
    const files = [
      { night: '2026-11-20', filter: 'Ha', name: 'a.fits', size: 10 },
      { night: '2026-11-20', filter: 'OIII', name: 'b.fits', size: 10 },
      { night: '2026-11-21', filter: 'Ha', name: 'c.fits', size: 10 },
      { night: '2026-11-21', filter: 'Ha', name: 'd.fits', size: 10 },
      { night: '2026-11-22', filter: 'Ha', name: 'e.fits', size: 10 },
    ];
    // 20th complete; 21st has a short file; 22nd has nothing yet.
    const onDisk: Record<string, number> = {
      '/L/2026-11-20/Ha/a.fits': 10, '/L/2026-11-20/OIII/b.fits': 10,
      '/L/2026-11-21/Ha/c.fits': 10, '/L/2026-11-21/Ha/d.fits': 4,
    };
    expect(m.downloadedNights(files, '/L', (p: string) => onDisk[p] ?? -1)).toEqual(['2026-11-20']);
    expect(m.downloadedNights([], '/L', () => -1)).toEqual([]);
  });

  it('skips the files already there at the same size, and fetches the missing and the short ones', () => {
    const m = loadScript();
    const files = [
      { night: 'n', filter: 'HO', name: 'a.fits', size: 10 },
      { night: 'n', filter: 'HO', name: 'b.fits', size: 20 },
      { night: 'n', filter: 'HO', name: 'c.fits', size: 30 },
    ];
    const local: Record<string, number> = { '/l/n/HO/a.fits': 10, '/l/n/HO/b.fits': 5 };
    const plan = m.planSubframeFiles(files, '/l', (p: string) => local[p] ?? -1);
    expect(plan.skip.map((x: { file: { name: string } }) => x.file.name)).toEqual(['a.fits']);
    expect(plan.fetch.map((x: { file: { name: string } }) => x.file.name)).toEqual(['b.fits', 'c.fits']);
    expect(plan.bytes).toBe(50);
  });

  it('takes the server address out of a repository or API URL typed in Settings', () => {
    const m = loadScript();
    expect(m.serverBaseUrl('http://host:5050/plugins/pixinsight/')).toBe('http://host:5050');
    expect(m.serverBaseUrl('http://host:5050/plugins/pixinsight/updates.xri')).toBe('http://host:5050');
    expect(m.serverBaseUrl('http://host:5050/api/v1/')).toBe('http://host:5050');
    expect(m.serverBaseUrl(' http://host:5050/ ')).toBe('http://host:5050');
    expect(m.serverBaseUrl('https://example.org/nebulis')).toBe('https://example.org/nebulis');
    expect(m.serverBaseUrl('http://host/apiary')).toBe('http://host/apiary');
    expect(m.serverBaseUrl('')).toBe('http://localhost:3002');
  });

  it('lists each matched calibration set once, keeps the ticked filters, and names what is missing', () => {
    const m = loadScript();
    const set = (name: string) => ({ name, scope: null, folderName: 'Elendil', key: name, fileCount: 1, bytes: 10 });
    const plan = { groups: [
      { night: '2026-09-04', filter: 'H', precalibrated: false, dark: set('D180'), flat: set('F-H'), flatDark: null, bias: set('B'), issues: [] },
      { night: '2026-09-05', filter: 'H', precalibrated: false, dark: set('D180'), flat: null, flatDark: null, bias: set('B'),
        issues: [{ code: 'no_flat', severity: 'error' }] },
      { night: '2026-09-18', filter: 'SII', precalibrated: false, dark: set('D180'), flat: set('F-S'), flatDark: null, bias: set('B'), issues: [] },
      { night: '2026-09-19', filter: 'SII', precalibrated: true, dark: null, flat: null, flatDark: null, bias: null, issues: [] },
      { night: '2026-09-05', filter: 'H', precalibrated: false, dark: set('D180'), flat: null, flatDark: null, bias: set('B'),
        issues: [{ code: 'no_flat', severity: 'error' }] },
    ] };
    const all = m.calibrationBundlesFor(plan, []);
    expect(all.bundles.map((b: { type: string; name: string }) => `${b.type}:${b.name}`)).toEqual(['dark:D180', 'flat:F-H', 'bias:B', 'flat:F-S']);
    expect(all.groups).toBe(4);
    expect(all.problems).toEqual([{ severity: 'error', text: '2026-09-05 / H: no flat', code: 'no_flat', night: '2026-09-05', filter: 'H', nearest: null }]);
    const h = m.calibrationBundlesFor(plan, ['H']);
    expect(h.bundles.map((b: { name: string }) => b.name)).toEqual(['D180', 'F-H', 'B']);
  });

  it('with several rigs, gives each set its rig folder and repeats a shared dark in each rig', () => {
    const m = loadScript();
    const set = (name: string) => ({ name, scope: null, folderName: 'Elendil', key: name, fileCount: 1, bytes: 10 });
    const plan = {
      rigs: [{ id: 'a', folder: 'RIG_Elendil-Native' }, { id: 'b', folder: 'RIG_Elendil-Reducer-0-75x' }],
      groups: [
        { rig: 'a', night: '2026-09-12', filter: 'H', precalibrated: false, dark: set('D180'), flat: set('F80'), flatDark: null, bias: null, issues: [] },
        { rig: 'b', night: '2026-09-14', filter: 'H', precalibrated: false, dark: set('D180'), flat: set('F50'), flatDark: null, bias: null, issues: [] },
      ],
    };
    expect(m.calibrationBundlesFor(plan, []).bundles.map((b: { name: string; rig: string }) => `${b.rig}:${b.name}`)).toEqual([
      'RIG_Elendil-Native:D180', 'RIG_Elendil-Native:F80', 'RIG_Elendil-Reducer-0-75x:D180', 'RIG_Elendil-Reducer-0-75x:F50',
    ]);
    // One rig: no folder of its own.
    expect(m.calibrationBundlesFor({ ...plan, rigs: [plan.rigs[0]] }, []).bundles.every((b: { rig: unknown }) => b.rig === null)).toBe(true);
  });

  it('puts each rig\'s lights in its own folder when the list gives one', () => {
    const m = loadScript();
    const dirOf = (rig: string | null) => (rig ? `/w/${rig}/lights` : '/w/lights');
    expect(m.subframeLocalPath(dirOf, { night: '2026-09-12', filter: 'H', name: 'a.fit', rig: 'RIG_Elendil-Native' }))
      .toBe('/w/RIG_Elendil-Native/lights/2026-09-12/H/a.fit');
    expect(m.subframeLocalPath(dirOf, { night: '2026-09-12', filter: 'H', name: 'a.fit' })).toBe('/w/lights/2026-09-12/H/a.fit');
  });

  it('makes the web app favicon readable by Qt (the header icon): xlink:href, still valid XML', () => {
    const m = loadScript();
    const svg = fs.readFileSync(path.join(process.cwd(), 'public', 'favicon.svg'), 'utf8');
    const out = m.svgForQt(svg);
    expect(out).toMatch(/<image\b[^>]*\sxlink:href="data:image\/png;base64,/);
    expect(out).not.toMatch(/<image\b[^>]*\shref=/);
    expect(out).toContain('xmlns:xlink="http://www.w3.org/1999/xlink"');
    expect(m.svgForQt(out)).toBe(out);
  });

  it('shows integration as hours and minutes', () => {
    const m = loadScript();
    expect(m.formatIntegration(0)).toBe('-');
    expect(m.formatIntegration(1800)).toBe('30m');
    expect(m.formatIntegration(9 * 3600 + 25 * 60)).toBe('9h 25m');
  });

  it('describes a download in progress: files, calibration sets, size, speed and time left', () => {
    const m = loadScript();
    const MB = 1024 * 1024;
    expect(m.formatBytes(0)).toBe('0 MB');
    expect(m.formatBytes(300 * 1024)).toBe('300 KB');
    expect(m.formatBytes(12.4 * MB)).toBe('12.4 MB');
    expect(m.formatBytes(3.2 * 1024 * MB)).toBe('3.20 GB');
    expect(m.formatDuration(40)).toBe('40 s');
    expect(m.formatDuration(12 * 60)).toBe('12 min');
    expect(m.formatDuration(2 * 3600 + 5 * 60)).toBe('2 h 05 min');

    // 25 of 100 frames (500 MB of 2000 MB) in 10 s: 50 MB/s, 30 s to go.
    const p = { filesDone: 25, filesTotal: 100, setsDone: 0, setsTotal: 2, bytesDone: 500 * MB, bytesTotal: 2000 * MB };
    expect(m.progressText(p, 10)).toEqual({
      fraction: 0.25,
      text: '25 / 100 files  ·  0 / 2 calibration sets  ·  500.0 MB of 1.95 GB  ·  50.0 MB/s  ·  about 30 s left',
    });
    // Before a second has passed there is no speed to tell.
    expect(m.progressText(p, 0.5).text).toBe('25 / 100 files  ·  0 / 2 calibration sets  ·  500.0 MB of 1.95 GB');
    // Sizes unknown: the count drives the bar.
    expect(m.progressText({ filesDone: 0, filesTotal: 0, setsDone: 1, setsTotal: 4, bytesDone: 0, bytesTotal: 0 }, 5))
      .toEqual({ fraction: 0.25, text: '1 / 4 calibration sets' });
    // A failed file is told, and leaves what is left to fetch.
    expect(m.progressText({ filesDone: 1, filesTotal: 3, setsDone: 0, setsTotal: 0, failed: 1, bytesDone: 0, bytesTotal: 0 }, 5))
      .toEqual({ fraction: 0.5, text: '1 / 3 files  ·  1 failed' });
    expect(m.progressText({ filesDone: 0, filesTotal: 0, setsDone: 0, setsTotal: 0, bytesDone: 0, bytesTotal: 0 }, 0).text)
      .toBe('Preparing the download...');
  });
});

/**
 * NebulisAPI, the script API (#86), run in Node against the real routes. The PJSR client is synchronous and
 * this server lives in the same process, so each call runs twice or more: the first runs record the requests
 * the API makes, these are sent to the server for real, and the next run replays the answers (through the
 * client's own parseApiText, HTTP status included) until a run needs nothing new.
 */
describe('script API (NebulisAPI)', () => {
  type Answer = { text: string; status: number };
  const NEED = { need: true };
  let apiKey = '';
  let downloadDir = '';

  beforeAll(async () => {
    const { user } = await registerUser('scripter', 'password123');
    apiKey = createApiKeyForUser(user.id, 'agent').apiKey;
    downloadDir = fs.mkdtempSync(path.join(os.tmpdir(), 'neb-api-'));
  });

  afterAll(() => fs.rmSync(downloadDir, { recursive: true, force: true }));

  type Missing = { key: string; method: string; endpoint: string; body: unknown; headers?: Record<string, string> };
  /** Answers of the server, shared by every call below: a request asked once is replayed after. */
  const answers = new Map<string, Answer>();
  /** Library files by path, for the download tests (fetched from GET /library/file beforehand). */
  const library = new Map<string, Buffer>();
  /** Every request actually sent to the server, in order. */
  const sentBodies: Array<{ endpoint: string; body: unknown }> = [];

  /** PixInsight's File (static helpers, and an instance that reads and writes bytes) over the real disk. */
  class File {
    static get homeDirectory() { return downloadDir; }
    static systemTempDirectory = os.tmpdir();
    static exists(p: string) { return fs.existsSync(p) && fs.statSync(p).isFile(); }
    static directoryExists(p: string) { return fs.existsSync(p) && fs.statSync(p).isDirectory(); }
    static createDirectory(p: string) { fs.mkdirSync(p, { recursive: true }); }
    static remove(p: string) { fs.rmSync(p, { force: true }); }
    static move(from: string, to: string) { fs.renameSync(from, to); }
    static readTextFile(p: string) { return fs.readFileSync(p, 'utf8'); }
    static writeTextFile(p: string, text: string) { fs.writeFileSync(p, text); }
    fd = -1;
    position = 0;
    openForReading(p: string) { this.fd = fs.openSync(p, 'r'); this.position = 0; }
    createForWriting(p: string) { this.fd = fs.openSync(p, 'w'); }
    get size() { return fs.fstatSync(this.fd).size; }
    read(_type: number, n: number) {
      const b = Buffer.alloc(n);
      const got = fs.readSync(this.fd, b, 0, n, this.position);
      this.position += got;
      return b.subarray(0, got);
    }
    write(b: Buffer) { fs.writeSync(this.fd, b); }
    close() { fs.closeSync(this.fd); }
  }
  function FileInfo(this: { size: number; lastModified: Date }, p: string) {
    const st = fs.statSync(p);
    this.size = st.size;
    this.lastModified = st.mtime;
  }
  /** PixInsight's ExternalProcess, run to the end at once; curl is refused (it would wait on this same process). */
  class ExternalProcess {
    isStarting = false;
    isRunning = false;
    exitCode = -1;
    stdout = { utf8ToString: () => '' };
    start(program: string, args: string[]) {
      if (program === 'curl') throw new Error('no curl in these tests');
      const r = spawnSync(program, args);
      if (r.error) return false;
      this.exitCode = r.status ?? -1;
      const out = r.stdout?.toString() ?? '';
      this.stdout = { utf8ToString: () => out };
      return true;
    }
    kill() {}
  }
  /** PixInsight's Settings, kept for the whole file (uploads in progress live there). */
  const saved = new Map<string, unknown>();
  const Settings = { read: (k: string) => saved.get(k), write: (k: string, _t: number, v: unknown) => { saved.set(k, v); } };

  /**
   * The core, its client replaying `answers` (an unknown request goes to `missing` and stops the run) and
   * fetching library files from `library`, as the no-curl path does: through `.part`, then renamed.
   */
  function core(missing: Missing[]) {
    const m = evalPjsr(CORE_SOURCE, { File, FileInfo, ExternalProcess, Settings, console: { writeln: () => {} } });
    // The state of an upload changes with every chunk sent: its key counts them, so it is asked again after each.
    let chunksSent = 0;
    m.nebulisConfig.downloadDir = downloadDir;
    m.NebulisAPI.client = () => {
      const client = new m.NebulisClient(m.nebulisConfig);
      client.normalizeBaseUrl = () => baseUrl;
      client.chunkedUploadMinBytes = 1;
      client.request = (method: string, endpoint: string, body?: unknown) => {
        const key = `${method} ${endpoint} ${JSON.stringify(body ?? null)}${/^\/api\/v1\/uploads\/[^/]+$/.test(endpoint) ? ` #${chunksSent}` : ''}`;
        const a = answers.get(key);
        if (!a) { missing.push({ key, method, endpoint, body }); throw NEED; }
        return client.parseApiText(a.text, a.status);
      };
      client.sendChunk = (uploadId: string, index: number, chunkFile: string, start: number, length: number, size: number) => {
        const endpoint = `/api/v1/uploads/${uploadId}/chunks/${index}`;
        const key = `PUT ${endpoint}`;
        const a = answers.get(key);
        chunksSent++;
        if (!a) {
          missing.push({ key, method: 'PUT', endpoint, body: fs.readFileSync(chunkFile),
            headers: { 'Content-Type': 'application/octet-stream', 'Content-Range': `bytes ${start}-${start + length - 1}/${size}` } });
          throw NEED;
        }
        return client.parseApiText(a.text, a.status);
      };
      client.startLibraryFile = () => null;
      client.downloadLibraryFile = (libPath: string, target: string, size: number) => {
        const bytes = library.get(libPath);
        if (!bytes) throw new Error(`not in the test library: ${libPath}`);
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(`${target}.part`, bytes);
        if (bytes.length !== size) throw new Error('size differs');
        fs.renameSync(`${target}.part`, target);
      };
      client.downloadFileToDisk = (_url: string, target: string) => {
        fs.mkdirSync(path.dirname(target), { recursive: true });
        fs.writeFileSync(target, 'PK-calibration');
      };
      return client;
    };
    return m;
  }

  /**
   * Runs `call(NebulisAPI)` until it needs no new request, then returns its result after a JSON round trip
   * (what a caller reads is what survives JSON.stringify). `reset` runs before each attempt, so a run that
   * writes files starts from the same state every time.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  async function run(call: (api: any) => unknown, reset?: () => void): Promise<any> {
    for (let round = 0; round < 10; round++) {
      const missing: Missing[] = [];
      if (reset) reset();
      const m = core(missing);
      let result: unknown;
      try {
        result = JSON.parse(JSON.stringify(call(m.NebulisAPI) ?? null));
      } catch (err) {
        if (err !== NEED) throw err;
      }
      if (missing.length === 0) return result;
      for (const r of missing) {
        const raw = Buffer.isBuffer(r.body);
        const res = await fetch(`${baseUrl}${r.endpoint}`, {
          method: r.method,
          headers: { 'Content-Type': 'application/json', 'X-API-Key': apiKey, ...(r.headers ?? {}) },
          body: r.body === undefined || r.body === null ? undefined : raw ? new Uint8Array(r.body as Buffer) : JSON.stringify(r.body),
        });
        answers.set(r.key, { text: await res.text(), status: res.status });
        sentBodies.push({ endpoint: r.endpoint, body: r.body });
      }
    }
    throw new Error('the API kept asking for new requests');
  }

  it('has a version number', () => {
    expect(loadScript().NebulisAPI.version).toBe(2);
  });

  it('status(): server version, connector version and who the key acts as', async () => {
    const status = await run(api => api.status());
    expect(status.apiVersion).toBe(2);
    expect(typeof status.connectorVersion).toBe('string');
    expect(status.server).toEqual({ url: baseUrl, version: expect.any(String) });
    expect(status.user).toEqual({ username: 'scripter', displayName: expect.anything(), role: 'admin' });
  });

  it('objects(search): matched like the dialog search, in any spacing', async () => {
    const all = await run(api => api.objects());
    expect(all.map((o: { id: string }) => o.id)).toEqual(expect.arrayContaining(['M31', 'M76']));
    expect((await run(api => api.objects('andromeda'))).map((o: { id: string }) => o.id)).toEqual(['M31']);
    expect((await run(api => api.objects('m 76'))).map((o: { id: string }) => o.id)).toEqual(['M76']);
  });

  it('sessions(ref): nights with filters and exposures, and whether each is downloaded', async () => {
    const before = await run(api => api.sessions('Little Dumbbell'));
    expect(before.object).toEqual({ id: 'M76', name: expect.any(String) });
    expect(before.folder).toBe(`${downloadDir}/${loadScript().objectFolderName(before.object)}`);
    expect(before.sessions).toHaveLength(1);
    expect(before.sessions[0]).toMatchObject({ date: '2026-11-03', filters: ['Astro', 'VIS'], exposures: [60, 120], downloaded: false });

    // Every sub-frame of the night where a download puts it, at its size: the night reads downloaded.
    const list = await run(api => api.subframes('M76'));
    for (const f of list.files) {
      fs.mkdirSync(path.dirname(f.localPath), { recursive: true });
      fs.writeFileSync(f.localPath, 'x'.repeat(f.size));
    }
    const after = await run(api => api.sessions('M76'));
    expect(after.sessions[0].downloaded).toBe(true);
  });

  it('subframes(ref, options): the file list with each file\'s local path and whether it is there', async () => {
    const dest = path.join(downloadDir, 'elsewhere');
    const res = await run(api => api.subframes('M76', { dates: ['2026-11-03'], filters: ['VIS'], dest }));
    expect(res.folder).toBe(dest);
    expect(res.files).toHaveLength(1);
    expect(res.files[0]).toMatchObject({ night: '2026-11-03', filter: 'VIS', onDisk: false });
    expect(res.files[0].localPath).toBe(`${dest}/lights/2026-11-03/VIS/${res.files[0].name}`);
    expect(res.missing).toEqual([]);
  });

  it('plan(ref, options): the stacking plan, with the calibration sets to fetch', async () => {
    const plan = await run(api => api.plan('M31', { dates: ['2024-10-08'] }));
    expect(Array.isArray(plan.groups)).toBe(true);
    expect(plan.groups[0]).toMatchObject({ night: '2024-10-08', filter: 'LP' });
    expect(plan.calibration).toEqual({ bundles: expect.any(Array), problems: expect.any(Array), groups: 1 });
    // Every night when none is given.
    const all = await run(api => api.plan('M31'));
    const nights = (await run(api => api.sessions('M31'))).sessions.map((n: { date: string }) => n.date);
    expect([...new Set(all.groups.map((g: { night: string }) => g.night))].sort()).toEqual(nights.sort());
  });

  it('errors carry a code and the HTTP status, and survive JSON.stringify', async () => {
    const notFound = await run(api => { try { api.sessions('NGC 9999'); } catch (e) { if (e === NEED) throw e; return e; } });
    expect(notFound).toEqual({ code: 'NOT_FOUND', status: 404, message: expect.stringContaining('NGC 9999') });

    const serverError = await run(api => {
      const client = api.client();
      try { client.fetchStackingPlan('NOPE', ['2024-10-08']); } catch (e) { if (e === NEED) throw e; return e; }
    });
    expect(serverError).toMatchObject({ code: 'NOT_FOUND', status: 404 });
  });

  describe('download(ref, options)', () => {
    const dest = () => path.join(downloadDir, 'dl');
    /** Every file of the object's nights, as the server serves it. */
    async function fillLibrary(ref: string) {
      const list = await run(api => api.subframes(ref, { keptOnly: false }));
      for (const f of list.files) {
        library.set(f.path, Buffer.from(await (await fetch(`${baseUrl}/api/v1/library/file?path=${encodeURIComponent(f.path)}`)).arrayBuffer()));
      }
      return list.files as Array<{ path: string; name: string; night: string; filter: string }>;
    }
    const partsLeft = (dir: string): string[] =>
      fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).filter(f => f.endsWith('.part'));

    it('stopped through isCancelled, then run again: every file byte for byte, no .part left', async () => {
      const files = await fillLibrary('M76');
      let asked = 0;
      const progress: Array<{ filesDone: number; filesTotal: number; text: string }> = [];
      const stopped = await run(api => api.download('M76', {
        dest: dest(), calibrations: false,
        // Stops once the first file is in: asked before each file and while it runs.
        isCancelled: () => ++asked > 2,
        onProgress: (v: { filesDone: number; filesTotal: number; text: string }) => progress.push(v),
      }), () => { asked = 0; progress.length = 0; fs.rmSync(dest(), { recursive: true, force: true }); });
      expect(stopped.stopped).toBe(true);
      expect(stopped.lights).toMatchObject({ total: 3, skipped: 0, stopped: true });
      expect(stopped.lights.downloaded).toBeGreaterThan(0);
      expect(stopped.lights.downloaded).toBeLessThan(3);
      expect(stopped.manifests).toEqual([]);
      expect(progress.some(v => v.filesTotal === 3 && v.filesDone === 0)).toBe(true);
      // Stopped: the object is not marked as processing, so the board leaves its projects where they were.
      expect(sentBodies.filter(b => b.endpoint.endsWith('/M76/processing-status'))).toEqual([]);

      // The run is replayed until every answer is known; the status comes after the files, so its answer is asked for
      // first, and the run below goes through once instead of finding its own files on a second round.
      await run(api => api.client().setProcessingStatus('M76', 'processing'));
      const again = await run(api => api.download('M76', { dest: dest(), calibrations: false }));
      expect(again.stopped).toBe(false);
      expect(again.lights).toMatchObject({ total: 3 - stopped.lights.downloaded, skipped: stopped.lights.downloaded, failed: [] });
      expect(again.progress).toMatchObject({ filesDone: 3 - stopped.lights.downloaded, fraction: 1 });
      for (const f of files) {
        const local = path.join(dest(), 'lights', f.night, f.filter, f.name);
        expect(fs.readFileSync(local)).toEqual(library.get(f.path));
      }
      expect(partsLeft(dest())).toEqual([]);
      expect((await api('GET', '/library/objects/M76')).body.data.processingStatus).toBe('processing');
    });

    it('fetches the matched calibration into calibrations/<type>/<set>/ and reports what is missing', async () => {
      await fillLibrary('M31');
      const res = await run(api => api.download('M31', { dest: path.join(downloadDir, 'm31'), dates: ['2024-10-08'] }),
        () => fs.rmSync(path.join(downloadDir, 'm31'), { recursive: true, force: true }));
      expect(res.lights.failed).toEqual([]);
      expect(res.calibration.needed).toBe(true);
      expect(res.calibration.downloaded + res.calibration.here).toBeGreaterThan(0);
      // No unzip tool outside PixInsight here: the zip stays where it came, and the summary says so.
      expect(res.calibration.notUnpacked.length).toBe(res.calibration.downloaded);
      for (const issue of res.issues) {
        expect(Object.keys(issue).sort()).toEqual(['code', 'filter', 'nearest', 'night', 'severity', 'text']);
        expect(issue.night).toBe('2024-10-08');
      }
    });

    it('a filter picked by the name its files carry still finds the plan\'s groups, named after the alias', async () => {
      // With LP aliased to LPro, the files say LP and the plan groups them under LPro.
      db.prepare('INSERT OR REPLACE INTO filterAliases (alias, canonical) VALUES (?, ?)').run('lp', 'LPro');
      answers.clear();
      try {
        const plan = await run(api => api.plan('M31', { dates: ['2024-10-08'], filters: ['LP'] }));
        expect(plan.groups[0]).toMatchObject({ night: '2024-10-08', filter: 'LPro' });
        expect(plan.calibration.groups).toBe(1);

        await fillLibrary('M31');
        const where = path.join(downloadDir, 'alias');
        const res = await run(api => api.download('M31', { dest: where, dates: ['2024-10-08'], filters: ['LP'] }),
          () => fs.rmSync(where, { recursive: true, force: true }));
        expect(res.lights.failed).toEqual([]);
        expect(res.lights.total + res.lights.skipped).toBeGreaterThan(0);
        expect(res.calibration.needed).toBe(true);
        const manifest = JSON.parse(fs.readFileSync(path.join(where, 'manifest.json'), 'utf8'));
        expect(manifest.groups.map((g: { filter: string }) => g.filter)).toEqual(['LPro']);
        expect(manifest.download.filters).toEqual(['LPro']);
      } finally {
        db.prepare('DELETE FROM filterAliases WHERE alias = ?').run('lp');
        answers.clear();
      }
    });

    describe('manifest.json', () => {
      beforeAll(() => {
        // A second night for M76, downloaded on its own after the first.
        fs.writeFileSync(path.join(LIBRARY_DIR, 'M76', 'M 76_60s60_Astro_20261105-210052583_18C.fits'), 'fits-night-2');
        stmts.addSession.run('M76', '2026-11-05');
        // The library changed: the answers recorded before are out of date.
        answers.clear();
      });

      it('one download, then another of a new night: one manifest listing both, as the files on disk', async () => {
        const where = path.join(downloadDir, 'manifest');
        await fillLibrary('M76');
        const first = await run(api => api.download('M76', { dest: where, dates: ['2026-11-03'], calibrations: false }),
          () => fs.rmSync(where, { recursive: true, force: true }));
        expect(first.manifests).toEqual([path.join(where, 'manifest.json')]);
        const one = JSON.parse(fs.readFileSync(first.manifests[0], 'utf8'));
        expect(one).toMatchObject({ objectId: 'M76', objectName: expect.any(String), nights: ['2026-11-03'] });
        expect(one.download).toMatchObject({ tool: 'Nebulis Connector for PixInsight', nights: ['2026-11-03'], filters: [], keptOnly: true,
          serverVersion: expect.any(String), connectorVersion: expect.any(String) });

        await run(api => api.download('M76', { dest: where, dates: ['2026-11-05'], calibrations: false }));
        const both = JSON.parse(fs.readFileSync(path.join(where, 'manifest.json'), 'utf8'));
        expect(both.nights).toEqual(['2026-11-03', '2026-11-05']);
        expect(both.downloads.map((d: { nights: string[] }) => d.nights)).toEqual([['2026-11-03'], ['2026-11-05']]);

        // The manifest's groups and the lights on disk tell the same story.
        const onDisk = fs.readdirSync(path.join(where, 'lights'), { recursive: true, encoding: 'utf8' })
          .filter(f => /\.fits?$/i.test(f)).map(f => f.split(path.sep).slice(0, 2).join('/'));
        const inManifest = both.groups.flatMap((g: { night: string; filter: string; frames: number }) => Array(g.frames).fill(`${g.night}/${g.filter}`));
        expect(onDisk.sort()).toEqual(inManifest.sort());
        expect(both.totals.lights).toBe(onDisk.length);
      });

      it('downloading a night again replaces its groups instead of adding them twice', () => {
        const m = loadScript();
        const group = (night: string, filter: string, frames: number) => ({ night, filter, frames, kept: frames, bytes: 1, issues: [] });
        const plan = (groups: unknown[]) => ({ objectId: 'X', includeNotKept: false, groups, unmeasuredByNight: {}, totals: {} });
        const meta = { objectName: 'X', connectorVersion: '1', downloadedAt: 'now' };
        const first = m.downloadManifest(plan([group('n1', 'H', 3), group('n1', 'O', 2)]), { dates: ['n1'], filters: [], keptOnly: true }, meta, null);
        const again = m.downloadManifest(plan([group('n1', 'H', 4), group('n1', 'O', 9)]), { dates: ['n1'], filters: ['H'], keptOnly: true }, meta, null);
        const merged = m.mergeManifest(m.mergeManifest(null, first), again);
        expect(merged.groups.map((g: { filter: string; frames: number }) => `${g.filter}:${g.frames}`)).toEqual(['H:4', 'O:2']);
        expect(merged.totals.lights).toBe(6);
        expect(merged.downloads).toHaveLength(2);
      });
    });
  });

  describe('uploadProject(path, ref, options): chunked and resumable', () => {
    const archive = () => path.join(downloadDir, 'M31_project.zip');
    let bytes: Buffer;

    beforeAll(() => {
      // 1 MiB chunks (the server's smallest), so a 2.5 MiB file goes in three.
      process.env.NEBULIS_UPLOAD_CHUNK_BYTES = String(1024 * 1024);
      bytes = Buffer.alloc(Math.round(2.5 * 1024 * 1024));
      for (let i = 0; i < bytes.length; i++) bytes[i] = (i * 7919) % 251;
      fs.writeFileSync(archive(), bytes);
    });
    afterAll(() => { delete process.env.NEBULIS_UPLOAD_CHUNK_BYTES; });

    it('stopped after the first part, then uploaded again: only the missing parts go, and the sha256 is checked', async () => {
      let asked = 0;
      const stopped = await run(api => api.uploadProject(archive(), 'M31', { title: 'Project', isCancelled: () => ++asked > 1 }),
        // Each attempt starts without the upload a previous attempt left in Settings.
        () => { asked = 0; saved.delete('Nebulis/PendingUploads'); });
      expect(stopped).toMatchObject({ stopped: true, sentBytes: 1024 * 1024, size: bytes.length });
      // A stop is not a failure, and the progress keeps what reached the server.
      expect(stopped.progress).toMatchObject({ failed: 0, filesDone: 0, filesTotal: 1, bytesDone: 1024 * 1024, bytesTotal: bytes.length });

      const before = sentBodies.length;
      const views: Array<{ bytesDone: number; filesTotal: number }> = [];
      const record = await run(api => api.uploadProject(archive(), 'M31', { title: 'Project', onProgress: (v: { bytesDone: number; filesTotal: number }) => views.push(v) }),
        () => { views.length = 0; });
      // The resumed upload starts from what the server has, not from zero: the first view that knows the file says so.
      expect(views.find(v => v.filesTotal > 0)?.bytesDone).toBe(1024 * 1024);
      const sentNow = sentBodies.slice(before).map(r => r.endpoint);
      // No new upload, and part 0 is not sent again.
      expect(sentNow.filter(e => e === '/api/v1/uploads')).toEqual([]);
      expect(sentNow.filter(e => /\/chunks\//.test(e)).map(e => e.replace(/.*\/chunks\//, ''))).toEqual(['1', '2']);
      expect(record).toMatchObject({ chunked: true });
      expect(JSON.stringify(record)).toContain('M31_project.zip');

      const start = sentBodies.find(r => r.endpoint === '/api/v1/uploads');
      const sha = spawnSync('sha256sum', [archive()]).stdout.toString().slice(0, 64);
      expect((start?.body as { sha256: string }).sha256).toBe(sha);
      // Done: nothing left to resume.
      expect(JSON.parse(String(saved.get('Nebulis/PendingUploads')))).toEqual({});

      const stored = await run(api => api.projects('M31'));
      expect(JSON.stringify(stored)).toContain('M31_project.zip');
    });

    it('a server without /uploads gets the single POST', () => {
      const m = evalPjsr(CORE_SOURCE, { File, FileInfo, ExternalProcess, Settings, console: { writeln: () => {} } });
      const client = new m.NebulisClient(new m.NebulisSettings());
      client.chunkedUploadMinBytes = 1;
      client.request = () => ({ ok: false, error: 'Cannot POST', code: 'NOT_NEBULIS', statusCode: 404 });
      const posts: string[] = [];
      client.uploadFile = (endpoint: string) => { posts.push(endpoint); return { id: 'single' }; };
      expect(client.uploadProjectArchive('M31', archive(), 'x')).toEqual({ id: 'single' });
      expect(posts).toEqual(['/api/v1/library/objects/M31/project-archives']);
    });

    it('refuses what is not a project file, and tells a viewer key what to do', async () => {
      const notProject = path.join(downloadDir, 'notes.txt');
      fs.writeFileSync(notProject, 'x');
      const err = await run(api => { try { api.uploadProject(notProject, 'M31'); } catch (e) { if (e === NEED) throw e; return e; } });
      expect(err).toMatchObject({ code: 'UNSUPPORTED_FILE_TYPE' });
      const m = loadScript();
      expect(m.uploadError(Object.assign(new Error('Admin only'), { code: 'FORBIDDEN' })).message).toBe(m.ADMIN_KEY_NEEDED);
    });
  });

  describe('publish(viewId, ref, options)', () => {
    /** A PixInsight view and image window, enough for the export: the hidden copy writes a small file. */
    function pixinsight(median: number) {
      const view = { id: 'M31_final', isNull: false, image: { width: 4, height: 3, numberOfChannels: 3, isColor: true, median: () => median } };
      class ImageWindow {
        static activeWindow = { isNull: false, mainView: view };
        static windowById(id: string) { return id === view.id ? ImageWindow.activeWindow : { isNull: true }; }
        mainView = { beginProcess() {}, endProcess() {}, image: { assign() {} } };
        saveAs(p: string) { fs.writeFileSync(p, 'jpeg-bytes'); return true; }
        forceClose() {}
      }
      return { view, ImageWindow };
    }

    it('under two nights: a processing run ties them, and the object shows Processed', async () => {
      const { ImageWindow } = pixinsight(0.2);
      const uploads: Array<{ endpoint: string; fields: Record<string, string> }> = [];
      const res = await run(api => {
        const make = api.client;
        api.client = () => {
          const client = make();
          client.uploadFile = (endpoint: string, _field: string, _file: string, fields: Record<string, string>) => {
            uploads.push({ endpoint, fields });
            return { id: 'img' };
          };
          return client;
        };
        (globalThis as Record<string, unknown>).ImageWindow = ImageWindow;
        try {
          return api.publish('M31_final', 'M31', { title: 'Final', nights: ['2026-01-01', '2024-10-08'], markProcessed: true });
        } finally {
          delete (globalThis as Record<string, unknown>).ImageWindow;
        }
      }, () => { uploads.length = 0; });
      expect(res).toMatchObject({ view: 'M31_final', nights: ['2024-10-08', '2026-01-01'], format: 'jpeg', processed: true, image: { id: 'img' } });
      expect(typeof res.runId).toBe('string');
      // The upload counts as one file in the progress, not as a download that never started.
      expect(res.progress).toMatchObject({ filesTotal: 1, filesDone: 1 });
      expect(res.progress.text).not.toMatch(/Preparing/);
      expect(uploads).toEqual([{ endpoint: '/api/v1/library/objects/M31/sessions/2026-01-01/processed-images',
        fields: { title: 'Final', runId: res.runId } }]);
      // Read afresh: an earlier test's answer for the same list may be kept from before a download marked it Processing.
      for (const key of [...answers.keys()]) if (key.startsWith('GET /api/v1/library/objects')) answers.delete(key);
      const objects = await run(api => api.objects('M31'));
      expect(objects[0].processingStatus).toBe('processed');
    });

    it('sends the processes applied to the picture as its notes, unless history is false (jjmartres/nebulis#101)', async () => {
      const { view, ImageWindow } = pixinsight(0.2);
      const step = (id: string) => ({ processId: () => id });
      const history = (list: string[]) => ({ length: list.length, at: (i: number) => step(list[i]) });
      Object.assign(view, { initialProcessing: history(['ImageIntegration', 'DynamicCrop']),
                            processing: history(['SPCC', 'HistogramTransformation', 'HistogramTransformation']) });
      const uploads: Array<Record<string, string>> = [];
      const publish = (options: Record<string, unknown>) => run(api => {
        const make = api.client;
        api.client = () => {
          const client = make();
          client.uploadFile = (_e: string, _f: string, _file: string, fields: Record<string, string>) => { uploads.push(fields); return { id: 'img' }; };
          return client;
        };
        (globalThis as Record<string, unknown>).ImageWindow = ImageWindow;
        try {
          return api.publish('M31_final', 'M31', { title: 'Final', nights: ['2024-10-08'], ...options });
        } finally {
          delete (globalThis as Record<string, unknown>).ImageWindow;
        }
      }, () => { uploads.length = 0; });
      const text = 'Processed in PixInsight: ImageIntegration > DynamicCrop > SPCC > HistogramTransformation x2';
      const res = await publish({});
      expect(res.history).toBe(text);
      expect(uploads).toEqual([{ title: 'Final', runId: '', notes: text }]);
      const without = await publish({ history: false });
      expect(without.history).toBe('');
      expect(uploads).toEqual([{ title: 'Final', runId: '' }]);
      const own = await publish({ notes: 'WBPP (ESD)\nSPCC\nGHS stretch' });
      expect(own.history).toBe('WBPP (ESD)\nSPCC\nGHS stretch');
      expect(uploads).toEqual([{ title: 'Final', runId: '', notes: 'WBPP (ESD)\nSPCC\nGHS stretch' }]);
    });

    it('refuses a linear view unless asked', () => {
      const { view } = pixinsight(0.001);
      const m = loadScript();
      expect(() => m.runPublish({}, { id: 'M31' }, view, {}, {})).toThrow(/looks linear/);
    });
  });

  it('object(ref): what the object is, without the library\'s own bookkeeping', async () => {
    const obj = await run(api => api.object('Andromeda'));
    expect(obj).toMatchObject({ id: 'M31', name: 'Andromeda Galaxy', type: 'Galaxy', constellation: 'Andromeda',
      aliases: expect.any(Array), nicknames: expect.any(Array), telescopeIds: expect.any(Array) });
    expect(Object.keys(obj).sort()).toEqual(['aliases', 'catalogId', 'constellation', 'dec', 'id', 'lastSessionDate', 'magnitude',
      'name', 'nicknames', 'primaryTelescopeId', 'processingStatus', 'ra', 'sessionCount', 'sizeArcmin', 'telescopeIds', 'type']);
  });

  it('analysis(ref, options): every frame of each night with its verdict, review and download path', async () => {
    const nights: string[] = [];
    const res = await run(api => api.analysis('M76', { dates: ['2026-11-03'], onProgress: (v: { night: string }) => nights.push(v.night) }),
      () => { nights.length = 0; });
    expect(res.object).toEqual({ id: 'M76', name: expect.any(String) });
    expect(res.stopped).toBe(false);
    expect(nights).toEqual(['2026-11-03']);
    expect(res.nights).toHaveLength(1);
    const night = res.nights[0];
    expect(night).toMatchObject({ date: '2026-11-03', total: 3, measured: 0, graded: true });
    expect(night.frames).toHaveLength(3);
    for (const f of night.frames) {
      expect(Object.keys(f).sort()).toEqual(['filter', 'kept', 'localPath', 'metrics', 'name', 'night', 'path', 'review',
        'timestamp', 'verdict']);
      // Not measured here: no metrics, no verdict, kept by default.
      expect(f).toMatchObject({ night: '2026-11-03', metrics: null, verdict: null, review: null, kept: true });
      expect(f.localPath).toBe(`${res.folder}/lights/2026-11-03/${f.filter}/${f.name}`);
    }
    const stopped = await run(api => api.analysis('M76', { dates: ['2026-11-03'], isCancelled: () => true }));
    expect(stopped).toMatchObject({ stopped: true, nights: [] });
  });

  it('review(ref, decisions): a frame rejected by its download path leaves the kept sub-frames, and comes back', async () => {
    const before = await run(api => api.analysis('M76', { dates: ['2026-11-03'] }));
    const target = before.nights[0].frames[0];
    const res = await run(api => api.review('M76', [
      { frame: target.localPath.split('/').join('\\'), keep: false },
      { frame: 'M31/not-a-frame.fit', keep: false },
      { frame: before.nights[0].frames[1].path, keep: 'yes' },
    ]));
    expect(res.updated).toEqual([{ frame: target.localPath.split('/').join('\\'), path: target.path, keep: false }]);
    expect(res.unmatched.map((u: { frame: string }) => u.frame)).toEqual(['M31/not-a-frame.fit', before.nights[0].frames[1].path]);

    // A night downloaded to another folder than the default: found by the end of its path.
    const elsewhere = path.join(downloadDir, 'somewhere-else', 'lights', '2026-11-03', before.nights[0].frames[2].filter, before.nights[0].frames[2].name);
    const moved = await run(api => api.review('M76', [{ frame: elsewhere, keep: true }]));
    expect(moved).toEqual({ updated: [{ frame: elsewhere, path: before.nights[0].frames[2].path, keep: true }], unmatched: [] });
    answers.clear();
    await run(api => api.review('M76', [{ frame: before.nights[0].frames[2].path, keep: null }]));

    // Fresh answers from here on: the server's state changed.
    answers.clear();
    const after = await run(api => api.analysis('M76', { dates: ['2026-11-03'] }));
    expect(after.nights[0].frames.find((f: { path: string }) => f.path === target.path)).toMatchObject({ review: 'reject', kept: false });
    const kept = await run(api => api.subframes('M76', { dates: ['2026-11-03'] }));
    expect(kept.files.map((f: { path: string }) => f.path)).not.toContain(target.path);
    expect(kept.files).toHaveLength(2);

    // keep: null follows the grade again.
    answers.clear();
    const reset = await run(api => api.review('M76', [{ frame: target.path, keep: null }]));
    expect(reset.updated).toEqual([{ frame: target.path, path: target.path, keep: null }]);
    answers.clear();
    expect((await run(api => api.subframes('M76', { dates: ['2026-11-03'] }))).files).toHaveLength(3);

    const bad = await run(api => { try { api.review('M76', []); } catch (e) { if (e === NEED) throw e; return e; } });
    expect(bad).toMatchObject({ code: 'BAD_ARGUMENT' });
  });

  it('telescopes(): what each one is, never how Nebulis reaches it', async () => {
    const profile = createProfile({ name: 'Backyard refractor', model: 'Custom', kind: 'other', hostname: 'scope-host.example',
      shareName: 'secret-share', username: 'scope-user', password: 'scope-password', localPath: '/mnt/scope-drive' });
    addTransport(profile.id, { kind: 'smb', hostname: 'transport-host.example', username: 'transport-user', password: 'transport-password' });
    const list = await run(api => api.telescopes());
    const mine = list.find((t: { id: string }) => t.id === profile.id);
    expect(mine).toMatchObject({ name: 'Backyard refractor', model: 'Custom', archived: false, usedFilters: [], opticalConfigs: [] });
    expect(Object.keys(mine).sort()).toEqual(['activeOpticalConfigId', 'archived', 'color', 'id', 'kind', 'model', 'name',
      'opticalConfigs', 'rig', 'sessionCount', 'usedFilters']);
    const text = JSON.stringify(list);
    for (const secret of ['scope-host', 'secret-share', 'scope-user', 'scope-password', 'scope-drive', 'transport-host', 'transport-user',
      'transport-password', 'transports', 'hostname', 'password']) {
      expect(text).not.toContain(secret);
    }
  });

  it('site(): the active observing site', async () => {
    const site = createSite({ name: 'Test field', latitude: 12.5, longitude: -3.25, timezone: 'UTC', bortleClass: 4 });
    setActiveSite(site.id);
    const res = await run(api => api.site());
    expect(res).toEqual({ id: site.id, name: 'Test field', latitude: 12.5, longitude: -3.25, timezone: 'UTC', bortleClass: 4,
      darkness: expect.any(String), minAltitude: expect.any(Number) });
  });

  it('snr(ref): the signal-to-noise per filter, against the goal', async () => {
    const res = await run(api => api.snr('M31'));
    expect(res.object).toEqual({ id: 'M31', name: expect.any(String) });
    expect(typeof res.goal).toBe('number');
    expect(Array.isArray(res.filters)).toBe(true);
    for (const f of res.filters) {
      expect(f).toEqual(expect.objectContaining({ filter: expect.anything(), snr: expect.any(Number), goal: expect.any(Number),
        frames: expect.any(Number), measuredFrames: expect.any(Number) }));
    }
  });

  it('an ambiguous name lists the candidates instead of guessing', () => {
    const m = loadScript();
    const objects = [{ id: 'NGC7000', name: 'North America Nebula' }, { id: 'IC5070', name: 'Pelican Nebula' }];
    expect(() => m.resolveObject(objects, 'nebula')).toThrow(/NGC7000, IC5070/);
    expect(m.resolveObject(objects, 'ngc 7000').id).toBe('NGC7000');
    expect(m.resolveObject(objects, 'pelican').id).toBe('IC5070');
  });
});
