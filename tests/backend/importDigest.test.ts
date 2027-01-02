import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-importdigest-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { noteAutomaticImport, noteQuietCheck, runImportDigest } from '../../server/lib/alerts/importDigest';
import { _setRetryDelayForTests } from '../../server/lib/alerts/delivery';
import { createAlertChannel, deleteAlertChannel, getAlertState, listAlertChannels, setAlertConfig, setAlertState } from '../../server/lib/alerts/store';
import { writeImportHistory } from '../../server/lib/library/importHistory';
import { createSite, setActiveSite } from '../../server/lib/observingSites';
import type { AlertChannelKind, ImportAlertData } from '../../server/lib/alerts/types';
import type { ImportStatus, TouchedObject, TouchedSession } from '../../server/lib/library/importTypes';

let receiver: http.Server;
let base: string;
let received: { url: string; body: string }[] = [];
let reply = 200;

beforeAll(async () => {
  _setRetryDelayForTests(1);
  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      received.push({ url: req.url ?? '', body });
      res.statusCode = reply;
      res.end();
    });
  });
  await new Promise<void>(resolve => receiver.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
  setActiveSite(createSite({ name: 'Backyard', latitude: 41.6, longitude: -93.6, timezone: 'America/Chicago' }).id);
});

afterAll(async () => {
  await new Promise<void>(resolve => receiver.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  received = [];
  reply = 200;
  for (const c of listAlertChannels()) deleteAlertChannel(c.id);
  setAlertConfig({ language: 'en' });
  setAlertState('import.pending', {});
});

const channel = (kind: AlertChannelKind, path = kind) => createAlertChannel({ name: path, kind, url: `${base}/${path}`, events: ['import.finished', 'import.failed'] });

/** A Chicago wall-clock time in December (UTC-6). */
const at = (day: number, time: string) => new Date(new Date(`2026-12-${String(day).padStart(2, '0')}T${time}:00Z`).getTime() + 6 * 3_600_000);

const batch = (object: string, newFiles: number): ImportAlertData => ({
  source: 'telescope', telescopeName: 'Seestar', newFiles, manual: false, error: null,
  objects: [{ objectId: object, name: object, isNew: false }],
  sessions: [{ objectId: object, objectName: object, date: '2026-12-10' }],
});

function aNight(): void {
  noteAutomaticImport(batch('M31', 100), at(10, '23:00'));
  noteAutomaticImport(batch('M31', 112), at(11, '00:15'));
  noteAutomaticImport(batch('M42', 200), at(11, '01:30'));
  noteAutomaticImport(batch('M42', 100), at(11, '02:45'));
  noteAutomaticImport(batch('M81', 100), at(11, '04:00'));
}

describe('the import summary', () => {
  it('sends one summary for a night', async () => {
    channel('slack');
    aNight();
    noteQuietCheck('Seestar');
    expect(await runImportDigest(at(11, '06:59'))).toBe(0);
    expect(await runImportDigest(at(11, '07:00'))).toBe(1);
    expect(JSON.parse(received[0]!.body).text).toBe('*3 objects added*\nM31, M42, M81. 612 new files from Seestar.');
    expect(await runImportDigest(at(11, '07:01'))).toBe(0);
    expect(received).toHaveLength(1);
  });

  it('holds an evening import from 20:00', async () => {
    channel('slack');
    noteAutomaticImport(batch('M31', 5), at(10, '19:58'));
    noteQuietCheck('Seestar');
    expect(await runImportDigest(at(10, '20:00'))).toBe(0);
    expect(await runImportDigest(at(11, '07:00'))).toBe(1);
  });

  it('sends after two hours when the telescope is off', async () => {
    channel('slack');
    noteAutomaticImport(batch('M31', 5), at(10, '13:00'));
    expect(await runImportDigest(at(10, '14:59'))).toBe(0);
    expect(await runImportDigest(at(10, '15:00'))).toBe(1);
  });

  it('sends at the first quiet check in the day, but not after more files', async () => {
    channel('slack');
    noteAutomaticImport(batch('M31', 5), at(10, '13:00'));
    expect(await runImportDigest(at(10, '13:10'))).toBe(0);
    noteQuietCheck('Another telescope');
    expect(await runImportDigest(at(10, '13:12'))).toBe(0);
    noteQuietCheck('Seestar');
    noteAutomaticImport(batch('M31', 5), at(10, '13:20'));
    expect(await runImportDigest(at(10, '13:20'))).toBe(0);
    noteQuietCheck('Seestar');
    expect(await runImportDigest(at(10, '13:30'))).toBe(1);
    expect(JSON.parse(received[0]!.body).text).toContain('M31: 10 new files');
  });

  it('keeps each telescope apart', async () => {
    channel('slack');
    noteAutomaticImport(batch('M31', 5), at(10, '13:00'));
    noteAutomaticImport({ ...batch('M42', 7), telescopeName: 'Dwarf' }, at(10, '13:00'));
    expect(await runImportDigest(at(10, '15:00'))).toBe(2);
    expect(received.map(r => JSON.parse(r.body).text).sort()).toEqual(['*M31: 5 new files*\nFrom Seestar.', '*M42: 7 new files*\nFrom Dwarf.']);
  });

  it('survives a restart', async () => {
    channel('slack');
    aNight();
    vi.resetModules();
    const again = await import('../../server/lib/alerts/importDigest');
    expect(again.runImportDigest).not.toBe(runImportDigest);
    expect(await again.runImportDigest(at(11, '07:00'))).toBe(1);
    expect(JSON.parse(received[0]!.body).text).toContain('612 new files');
  });

  it('retries when every delivery fails, three times at most', async () => {
    channel('slack');
    reply = 404;
    noteAutomaticImport(batch('M31', 5), at(10, '13:00'));
    expect(await runImportDigest(at(10, '15:00'))).toBe(0);
    expect(await runImportDigest(at(10, '15:14'))).toBe(0);
    expect(received).toHaveLength(1);
    await runImportDigest(at(10, '15:15'));
    await runImportDigest(at(10, '15:30'));
    await runImportDigest(at(10, '15:45'));
    expect(received).toHaveLength(3);
    expect(getAlertState('import.pending')).toEqual({});
  });

  it('is done when one of two destinations took it', async () => {
    channel('slack');
    createAlertChannel({ name: 'down', kind: 'discord', url: 'http://127.0.0.1:1/x', events: ['import.finished'] });
    noteAutomaticImport(batch('M31', 5), at(10, '13:00'));
    expect(await runImportDigest(at(10, '15:00'))).toBe(1);
    expect(getAlertState('import.pending')).toEqual({});
  });

  it('forgets the files when nobody listens', async () => {
    noteAutomaticImport(batch('M31', 5), at(10, '13:00'));
    expect(await runImportDigest(at(10, '15:00'))).toBe(0);
    expect(getAlertState('import.pending')).toEqual({});
  });

  it('keeps files that arrive while a summary is being sent', async () => {
    channel('slack');
    noteAutomaticImport(batch('M31', 5), at(10, '13:00'));
    const sending = runImportDigest(at(10, '15:00'));
    noteAutomaticImport(batch('M42', 7), at(10, '15:00'));
    expect(await sending).toBe(1);
    expect(await runImportDigest(at(10, '17:00'))).toBe(1);
    expect(JSON.parse(received[1]!.body).text).toContain('M42: 7 new files');
  });
});

describe('what an import run sends', () => {
  const run = (over: Partial<ImportStatus>, files: number) => writeImportHistory({
    startedAt: new Date().toISOString(), objectsTotal: 1, filesTotal: files, bytesTotal: 0, skipped: [], error: null, cancelled: false,
    manual: false, telescopeId: 't', telescopeName: 'Seestar', transportKind: 'smb', ...over,
  } as unknown as ImportStatus, {
    newFiles: Array.from({ length: files }, (_, i) => ({ name: `M31/f${i}.fit`, size: 1 })), bytesNew: files,
    objectsTouched: new Map(files ? [['M31', { objectId: 'M31', name: 'M31', isNew: false } as TouchedObject]] : []),
    sessionsTouched: new Map<string, TouchedSession>(), source: 'telescope',
  });
  const urls = () => received.map(r => r.url).sort();

  it('tells webhooks about every import at once', async () => {
    channel('webhook');
    channel('slack');
    for (const n of [1, 2, 3, 4, 5]) await run({}, n);
    await vi.waitFor(() => expect(received).toHaveLength(5));
    expect(urls()).toEqual(Array(5).fill('/webhook'));
    expect(received.map(r => JSON.parse(r.body).data.newFiles).sort()).toEqual([1, 2, 3, 4, 5]);
    expect(Object.values(getAlertState<Record<string, { data: ImportAlertData }>>('import.pending')!)[0]!.data.newFiles).toBe(15);
    received = [];
    // The summary is for people only.
    await runImportDigest(new Date(Date.now() + 48 * 3_600_000 - (Date.now() % 86_400_000) + 18 * 3_600_000));
    expect(urls()).toEqual(['/slack']);
  });

  it('counts an automatic check with nothing new as quiet', async () => {
    channel('slack');
    await run({}, 2);
    await run({}, 0);
    expect(Object.values(getAlertState<Record<string, { quiet: boolean }>>('import.pending')!)[0]!.quiet).toBe(true);
  });

  it('reports a manual import and a failed one at once', async () => {
    channel('webhook');
    channel('slack');
    await run({ manual: true }, 2);
    await vi.waitFor(() => expect(urls()).toEqual(['/slack', '/webhook']));
    received = [];
    await run({ error: 'disk full' }, 0);
    await vi.waitFor(() => expect(urls()).toEqual(['/slack', '/webhook']));
    expect(getAlertState('import.pending')).toEqual({});
  });

  it('counts the files of an automatic import that failed or was canceled part way', async () => {
    channel('slack');
    await run({ error: 'one file failed' }, 199);
    await run({ cancelled: true }, 3);
    const [entry] = Object.values(getAlertState<Record<string, { data: ImportAlertData }>>('import.pending')!);
    expect(entry!.data).toMatchObject({ newFiles: 202, error: null });
  });
});
