import { describe, it, expect, afterAll, afterEach, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';

// Redirect DATA_DIR / LIBRARY_DIR to a temp dir before any server module loads
// (paths.ts captures them at import time). Same recipe as projectArchives.test.ts.
const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _os = require('os') as typeof import('os');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-archive-contents-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import request from 'supertest';
import archiver from 'archiver';
import { LIBRARY_DIR } from '../../server/lib/paths';
import { stmts } from '../../server/lib/library/objects';
import { addProjectArchive } from '../../server/lib/library/projectArchives';
import { addProcessedImage } from '../../server/lib/library/processed';
import {
  parseProcessingReport,
  readArchiveContents,
  safeEntryPath,
  findArchiveEntry,
} from '../../server/lib/library/processingArchiveContents';
import { readZipDirectory, openZipEntryStream } from '../../server/lib/library/zipReader';
import { libraryRouter } from '../../server/routes/library';
import { spec } from '../../server/routes/openapi';
import { routeApp } from './helpers/routeApp';
import { buildZip, type ZipFixtureEntry } from './helpers/buildZip';

const REPORT_FIXTURE = fs.readFileSync(path.join(__dirname, 'fixtures', 'processing-report.v1.json'), 'utf8');
// A one-pixel PNG: enough for the preview route to have a real image to serve.
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64');

const staged: string[] = [];

afterAll(() => {
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  for (const p of staged) fs.rmSync(p, { force: true });
});

afterEach(() => {
  vi.restoreAllMocks();
});

function seedObject(objectId: string): void {
  stmts.upsertObject.run(
    objectId, objectId, 0, new Date().toISOString(), 0, null,
    null, null, null, null, null, null, null, null, null,
  );
  fs.mkdirSync(path.join(LIBRARY_DIR, objectId), { recursive: true });
}

function tempFile(name: string, data: Buffer | string): string {
  const p = path.join(os.tmpdir(), `archive-contents-${Date.now()}-${Math.random().toString(36).slice(2)}-${name}`);
  fs.writeFileSync(p, data);
  staged.push(p);
  return p;
}

function storeArchive(objectId: string, entries: ZipFixtureEntry[], name = 'run.zip') {
  seedObject(objectId);
  return addProjectArchive(objectId, tempFile(name, buildZip(entries)), name, 'application/zip', '', '', 'astroagent');
}

function archivePath(record: { path: string }): string {
  return path.join(LIBRARY_DIR, record.path);
}

const app = routeApp(libraryRouter);

describe('parseProcessingReport', () => {
  it('accepts the documented example', () => {
    const parsed = parseProcessingReport(REPORT_FIXTURE);
    expect('report' in parsed).toBe(true);
    if (!('report' in parsed)) return;
    expect(parsed.report.tool.name).toBe('astroagent');
    expect(parsed.report.stages).toHaveLength(2);
    expect(parsed.report.stages[1].decision).toBe('adjusted');
  });

  it('refuses a newer format version by name', () => {
    const json = JSON.parse(REPORT_FIXTURE);
    json.version = 2;
    const parsed = parseProcessingReport(JSON.stringify(json));
    expect(parsed).toEqual({ error: expect.stringContaining('version 2') });
  });

  it('refuses a decision outside the closed set, and plain garbage', () => {
    const json = JSON.parse(REPORT_FIXTURE);
    json.stages[0].decision = 'maybe';
    expect('error' in parseProcessingReport(JSON.stringify(json))).toBe(true);
    expect(parseProcessingReport('{not json')).toEqual({ error: 'report.json is not valid JSON' });
    // Another tool's report.json is not a broken Nebulis report.
    expect(parseProcessingReport('{"format":"something-else","version":1}')).toEqual({ foreign: true });
    expect(parseProcessingReport('{"target":"M20","stages":[]}')).toEqual({ foreign: true });
    expect(parseProcessingReport('[1,2]')).toEqual({ foreign: true });
  });
});

describe('safeEntryPath', () => {
  it('keeps ordinary relative names and normalizes backslashes', () => {
    expect(safeEntryPath('run/finals/M31.tif')).toBe('run/finals/M31.tif');
    expect(safeEntryPath('run\\log.txt')).toBe('run/log.txt');
    expect(safeEntryPath('run/')).toBe('run');
  });

  it('refuses anything that could point outside the archive', () => {
    for (const bad of ['../evil.sh', 'run/../../evil', '/etc/passwd', 'C:/Windows/x', '..\\evil', 'a//b', 'a/./b', 'a\u0000b', '']) {
      expect(safeEntryPath(bad), bad).toBeNull();
    }
  });
});

describe('readArchiveContents', () => {
  it('reads the report, finals, log and file list from an archive with report.json', async () => {
    const record = storeArchive('M31', [
      { name: 'M31_run/report.json', data: REPORT_FIXTURE, deflate: true },
      { name: 'M31_run/processing.log', data: 'line 1\nline 2\n', deflate: true },
      { name: 'M31_run/finals/M31_final.tif', data: Buffer.alloc(64) },
      { name: 'M31_run/previews/01-background.jpg', data: PNG },
      { name: 'M31_run/doc/index.html', data: '<script>alert(1)</script>' },
      { name: 'M31_run/icons.xpsm', data: '<xml/>' },
    ]);
    const c = await readArchiveContents(record.id, 'M31', archivePath(record));

    expect(c.reportError).toBeNull();
    expect(c.reportPath).toBe('M31_run/report.json');
    expect(c.report?.stages.map(s => s.name)).toEqual(['Background extraction', 'Noise reduction']);
    // Preview paths come back resolved against the report's own folder.
    expect(c.report?.stages[0].preview).toBe('M31_run/previews/01-background.jpg');
    expect(c.report?.stages[1].preview).toBeNull();
    expect(c.finalsSource).toBe('report');
    expect(c.finals).toEqual([expect.objectContaining({ path: 'M31_run/finals/M31_final.tif', title: 'M31 HaRGB', previewable: false })]);
    expect(c.log).toEqual({ path: 'M31_run/processing.log', text: 'line 1\nline 2\n', size: 14, truncated: false });
    expect(c.documents).toEqual(['M31_run/doc/index.html']);
    expect(c.entries.map(e => e.path)).toHaveLength(6);
    expect(c.entries.find(e => e.path.endsWith('.html'))).toMatchObject({ kind: 'document', previewable: false });
  });

  it('links a final to the processed image with the same name', async () => {
    seedObject('M33');
    const img = addProcessedImage('M33', null, tempFile('M33_final.jpg', PNG), 'M33_final.jpg', 'image/jpeg', 'Final M33', '');
    const record = storeArchive('M33', [{ name: 'finals/M33_final.tif', data: Buffer.alloc(8) }]);
    const c = await readArchiveContents(record.id, 'M33', archivePath(record));
    expect(c.finals[0].processedImage).toMatchObject({ id: img.id, title: 'Final M33' });
  });

  it('falls back to the file-name convention without a report', async () => {
    const record = storeArchive('NGC7000', [
      { name: 'run/finals/hoo.png', data: PNG },
      { name: 'run/NGC7000_final.xisf', data: Buffer.alloc(8) },
      { name: 'run/finalize_notes.png', data: PNG },
      { name: 'run/masters/master_light.xisf', data: Buffer.alloc(8) },
      { name: 'run/siril.log', data: 'other', deflate: true },
      { name: 'run/logs/processing.log', data: 'the one', deflate: true },
    ]);
    const c = await readArchiveContents(record.id, 'NGC7000', archivePath(record));
    expect(c.report).toBeNull();
    expect(c.reportError).toBeNull();
    expect(c.finalsSource).toBe('convention');
    expect(c.finals.map(f => f.path).sort()).toEqual(['run/NGC7000_final.xisf', 'run/finals/hoo.png']);
    expect(c.finals.find(f => f.path.endsWith('.png'))?.previewable).toBe(true);
    expect(c.log?.path).toBe('run/logs/processing.log');
  });

  it('says why an invalid report.json was refused and still lists the archive', async () => {
    const record = storeArchive('IC1396', [
      { name: 'report.json', data: JSON.stringify({ format: 'nebulis-processing-report', version: 1, stages: 'nope' }) },
      { name: 'final/IC1396.jpg', data: PNG },
      { name: 'run.log', data: 'log text' },
    ]);
    const c = await readArchiveContents(record.id, 'IC1396', archivePath(record));
    expect(c.report).toBeNull();
    expect(c.reportError).toMatch(/not a valid processing report/);
    expect(c.finals.map(f => f.path)).toEqual(['final/IC1396.jpg']);
    expect(c.log?.text).toBe('log text');
    expect(c.entries).toHaveLength(3);
  });

  // astroagent writes its own report.json at the root of every archive: target, stages with status/why, outputs.
  const ASTROAGENT_REPORT = JSON.stringify({
    target: 'M20', date: '2026-11-20', palette: 'SHO', summary: '76 subs',
    stages: [{ n: 2, name: 'Sub review', status: 'skipped', decision: 'skipped', why: 'Covered later' }],
    outputs: ['output/final/M20.jpg'],
  });

  it("passes over another tool's report.json without a warning, and lists it as a plain file", async () => {
    const record = storeArchive('M20', [
      { name: 'report.json', data: ASTROAGENT_REPORT },
      { name: 'final/M20_SHO.jpg', data: PNG },
    ]);
    const c = await readArchiveContents(record.id, 'M20', archivePath(record));
    expect(c.report).toBeNull();
    expect(c.reportError).toBeNull();
    expect(c.reportPath).toBeNull();
    expect(c.finalsSource).toBe('convention');
    expect(c.finals.map(f => f.path)).toEqual(['final/M20_SHO.jpg']);
    expect(c.entries.find(e => e.path === 'report.json')?.kind).toBe('other');
  });

  it("finds a Nebulis report below another tool's report.json", async () => {
    const record = storeArchive('M20', [
      { name: 'report.json', data: ASTROAGENT_REPORT },
      { name: 'nebulis/report.json', data: REPORT_FIXTURE },
    ]);
    const c = await readArchiveContents(record.id, 'M20', archivePath(record));
    expect(c.reportError).toBeNull();
    expect(c.reportPath).toBe('nebulis/report.json');
    expect(c.report?.stages.length).toBeGreaterThan(0);
    expect(c.entries.find(e => e.path === 'nebulis/report.json')?.kind).toBe('report');
  });

  it('leaves out entries with traversal names and ignores report paths that escape', async () => {
    const json = JSON.parse(REPORT_FIXTURE);
    json.stages[0].preview = '../../outside.png';
    json.finals = [{ path: '../evil.tif' }];
    const record = storeArchive('M45', [
      { name: 'report.json', data: JSON.stringify(json) },
      { name: '../evil.tif', data: 'x' },
      { name: '/abs/evil.png', data: PNG },
      { name: 'ok.txt', data: 'fine' },
    ]);
    const c = await readArchiveContents(record.id, 'M45', archivePath(record));
    expect(c.skipped).toBe(2);
    expect(c.entries.map(e => e.path).sort()).toEqual(['ok.txt', 'report.json']);
    expect(c.report?.stages[0].preview).toBeNull();
    expect(c.finals).toEqual([]);
    expect(await findArchiveEntry(archivePath(record), '../evil.tif')).toBeNull();
  });
});

describe('zipReader on a large archive', () => {
  it('lists from the central directory and streams only the requested entry', async () => {
    // A 48 MB stored entry between two small ones: listing must not touch it,
    // and streaming the last entry must only read that entry's bytes.
    const zipPath = tempFile('large.zip', '');
    await new Promise<void>((resolve, reject) => {
      const out = fs.createWriteStream(zipPath);
      const archive = archiver('zip', { store: true, forceZip64: true });
      out.on('close', () => resolve());
      archive.on('error', reject);
      archive.pipe(out);
      archive.append('first', { name: 'a.txt' });
      archive.append(Buffer.alloc(48 * 1024 * 1024, 7), { name: 'big/master.xisf' });
      archive.append('the last entry', { name: 'z.log' });
      void archive.finalize();
    });

    const spy = vi.spyOn(fs, 'createReadStream');
    const dir = await readZipDirectory(zipPath);
    expect(spy).not.toHaveBeenCalled();
    expect(dir.entries.map(e => [e.name, e.size])).toEqual([
      ['a.txt', 5],
      ['big/master.xisf', 48 * 1024 * 1024],
      ['z.log', 14],
    ]);

    const last = dir.entries[2];
    const stream = await openZipEntryStream(zipPath, last);
    const chunks: Buffer[] = [];
    for await (const chunk of stream) chunks.push(chunk as Buffer);
    expect(Buffer.concat(chunks).toString()).toBe('the last entry');

    expect(spy).toHaveBeenCalledTimes(1);
    const opts = spy.mock.calls[0][1] as { start: number; end: number };
    expect(opts.end - opts.start + 1).toBe(last.compressedSize);
    expect(opts.start).toBeGreaterThan(last.localHeaderOffset);
  });

  it('cuts off an entry that unpacks to more than it declares', async () => {
    const zip = buildZip([{ name: 'bomb.txt', data: 'x'.repeat(10_000), deflate: true }]);
    // Shrink the declared size in the central directory to 10 bytes.
    const cdAt = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    zip.writeUInt32LE(10, cdAt + 24);
    const zipPath = tempFile('bomb.zip', zip);
    const { entries } = await readZipDirectory(zipPath);
    const stream = await openZipEntryStream(zipPath, entries[0]);
    const drain = new Promise((resolve, reject) => { stream.on('error', reject); stream.on('end', resolve); stream.resume(); });
    await expect(drain).rejects.toThrow(/larger than the archive declares/);
  });

  it('refuses an entry whose compressed size runs past the end of the file', async () => {
    const zip = buildZip([{ name: 'short.txt', data: 'abc' }]);
    const cdAt = zip.indexOf(Buffer.from([0x50, 0x4b, 0x01, 0x02]));
    zip.writeUInt32LE(1_000_000, cdAt + 20);
    const zipPath = tempFile('short.zip', zip);
    const { entries } = await readZipDirectory(zipPath);
    await expect(openZipEntryStream(zipPath, entries[0])).rejects.toThrow(/past the end/);
  });
});

describe('archive contents routes', () => {
  it('GET /project-archives/:id/contents answers with the contents', async () => {
    const record = storeArchive('M51', [
      { name: 'report.json', data: REPORT_FIXTURE },
      { name: 'previews/01-background.jpg', data: PNG },
    ]);
    const res = await request(app).get(`/project-archives/${record.id}/contents`);
    expect(res.status).toBe(200);
    expect(res.body.data.archiveId).toBe(record.id);
    expect(res.body.data.report.tool.name).toBe('astroagent');
  });

  it('refuses a file that is not a zip, a damaged zip and an unknown id', async () => {
    seedObject('M8');
    const xpsm = addProjectArchive('M8', tempFile('icons.xpsm', '<xml/>'), 'icons.xpsm', 'application/octet-stream', '', '', '');
    expect((await request(app).get(`/project-archives/${xpsm.id}/contents`)).status).toBe(422);
    const broken = addProjectArchive('M8', tempFile('broken.zip', 'not a zip at all, just text'), 'broken.zip', 'application/zip', '', '', '');
    const res = await request(app).get(`/project-archives/${broken.id}/contents`);
    expect(res.status).toBe(422);
    expect(res.body.error.code).toBe('INVALID_ARCHIVE');
    expect((await request(app).get('/project-archives/proj_nope/contents')).status).toBe(404);
  });

  it('serves a safe image inline and everything else as a download', async () => {
    const record = storeArchive('M57', [
      { name: 'previews/p.png', data: PNG },
      { name: 'doc/index.html', data: '<script>alert(1)</script>', deflate: true },
    ]);
    const img = await request(app).get(`/project-archives/${record.id}/entry`).query({ path: 'previews/p.png' });
    expect(img.status).toBe(200);
    expect(img.headers['content-type']).toBe('image/png');
    expect(img.headers['content-disposition']).toMatch(/^inline/);
    expect(img.headers['x-content-type-options']).toBe('nosniff');
    expect(Buffer.from(img.body).equals(PNG)).toBe(true);

    const html = await request(app).get(`/project-archives/${record.id}/entry`).query({ path: 'doc/index.html' })
      .buffer(true).parse((res, cb) => { let s = ''; res.on('data', (c: Buffer) => { s += c.toString(); }); res.on('end', () => cb(null, s)); });
    expect(html.status).toBe(200);
    expect(html.headers['content-type']).toBe('application/octet-stream');
    expect(html.headers['content-disposition']).toMatch(/^attachment; filename="index.html"/);
    expect(html.body).toBe('<script>alert(1)</script>');

    const dl = await request(app).get(`/project-archives/${record.id}/entry`).query({ path: 'previews/p.png', download: '1' });
    expect(dl.headers['content-disposition']).toMatch(/^attachment/);
  });

  it('refuses a traversal path, a missing entry and a missing path', async () => {
    const record = storeArchive('M97', [
      { name: '../evil.png', data: PNG },
      { name: 'ok.png', data: PNG },
    ]);
    expect((await request(app).get(`/project-archives/${record.id}/entry`).query({ path: '../evil.png' })).status).toBe(404);
    expect((await request(app).get(`/project-archives/${record.id}/entry`).query({ path: 'missing.png' })).status).toBe(404);
    expect((await request(app).get(`/project-archives/${record.id}/entry`)).status).toBe(400);
  });

  it('is documented in the OpenAPI spec', () => {
    const paths = spec.paths as Record<string, Record<string, unknown>>;
    expect(paths['/library/project-archives/{id}/contents']?.get).toBeDefined();
    expect(paths['/library/project-archives/{id}/entry']?.get).toBeDefined();
  });
});
