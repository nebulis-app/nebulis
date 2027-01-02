import { describe, it, expect, beforeAll, afterAll, beforeEach } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';
import db from '../../server/lib/db';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { journalRouter } from '../../server/routes/journal';
import {
  JOURNAL_DIR,
  JournalError,
  addAttachment,
  createEntry,
  deleteAttachment,
  deleteEntry,
  getAttachmentFile,
  listEntries,
  updateEntry,
} from '../../server/lib/journal';

function tempUpload(contents: string): string {
  const p = path.join(os.tmpdir(), `journal-test-${Math.random().toString(36).slice(2)}`);
  fs.writeFileSync(p, contents);
  return p;
}

beforeEach(() => {
  db.prepare('DELETE FROM journalEntries').run();
  db.prepare('DELETE FROM journalAttachments').run();
  fs.rmSync(JOURNAL_DIR, { recursive: true, force: true });
});

describe('journal entries', () => {
  it('lists newest night first and oldest entry first inside a night', () => {
    const a = createEntry({ night: '2026-10-05', body: 'first' }, new Date('2026-10-06T01:00:00Z'));
    const b = createEntry({ night: '2026-10-06', body: 'later night' }, new Date('2026-10-07T01:00:00Z'));
    const c = createEntry({ night: '2026-10-05', body: 'second' }, new Date('2026-10-06T02:00:00Z'));
    expect(listEntries().map((e) => e.id)).toEqual([b.id, a.id, c.id]);
    expect(listEntries({ night: '2026-10-05' }).map((e) => e.body)).toEqual(['first', 'second']);
    expect(listEntries({ from: '2026-10-06', to: '2026-10-06' }).map((e) => e.id)).toEqual([b.id]);
  });

  it('scopes an entry to an object and a picture, and drops the picture without an object', () => {
    const e = createEntry({ night: '2026-10-06', objectId: 'M42', filePath: 'M42/2026-10-06/stacked.jpg', body: 'tilt in corners' });
    expect(e).toMatchObject({ objectId: 'M42', filePath: 'M42/2026-10-06/stacked.jpg' });
    expect(listEntries({ objectId: 'M42' })).toHaveLength(1);
    expect(createEntry({ night: '2026-10-06', filePath: 'x.jpg' }).filePath).toBeNull();
  });

  it('refuses a bad night and a path that climbs out', () => {
    expect(() => createEntry({ night: '10/06/2026' })).toThrow(JournalError);
    expect(() => createEntry({ night: '2026-10-06', objectId: 'M42', filePath: '../../etc/passwd' })).toThrow(/not valid/);
  });

  it('keeps checklist lines, trims them, and drops empty ones', () => {
    const e = createEntry({ night: '2026-10-06', title: 'Packing', checklist: [{ text: ' Batteries ', done: true }, { text: '  ', done: false }, { text: 'Dew strap', done: false }] });
    expect(e.checklist).toEqual([{ text: 'Batteries', done: true }, { text: 'Dew strap', done: false }]);
    const ticked = updateEntry(e.id, { checklist: [{ text: 'Batteries', done: true }, { text: 'Dew strap', done: true }] });
    expect(ticked.checklist.every((i) => i.done)).toBe(true);
    expect(ticked.title).toBe('Packing');
  });

  it('updates only what is sent', () => {
    const e = createEntry({ night: '2026-10-06', objectId: 'M42', body: 'one' });
    const u = updateEntry(e.id, { body: 'two' });
    expect(u).toMatchObject({ night: '2026-10-06', objectId: 'M42', body: 'two' });
    expect(() => updateEntry('nope', { body: 'x' })).toThrow(/not found/);
  });
});

describe('journal entries as a logbook', () => {
  it('keeps the kind and the time of the event, and orders a night by when things happened', () => {
    const late = createEntry({ night: '2026-12-01', kind: 'problem', body: 'Rotator stuck at the meridian', at: '2026-12-01T23:40:00+01:00' }, new Date('2026-12-02T08:00:00Z'));
    const early = createEntry({ night: '2026-12-01', kind: 'observation', body: 'Clear and cold', at: '2026-12-01T18:30:00Z' }, new Date('2026-12-02T08:05:00Z'));
    const note = createEntry({ night: '2026-12-01', body: 'Written in the morning' }, new Date('2026-12-02T08:10:00Z'));
    expect(late.at).toBe('2026-12-01T22:40:00.000Z');
    expect(late.kind).toBe('problem');
    expect(note.kind).toBeNull();
    expect(note.at).toBeNull();
    expect(listEntries({ night: '2026-12-01' }).map(e => e.id)).toEqual([early.id, late.id, note.id]);
    expect(listEntries({ kind: 'problem' }).map(e => e.id)).toEqual([late.id]);
  });

  it('clears or keeps the kind and the time on an update, and refuses what they cannot be', () => {
    const e = createEntry({ night: '2026-12-01', kind: 'problem', at: '2026-12-01T22:00:00Z', body: 'PA done twice' });
    expect(updateEntry(e.id, { body: 'Polar alignment done twice' })).toMatchObject({ kind: 'problem', at: '2026-12-01T22:00:00.000Z' });
    expect(updateEntry(e.id, { kind: null, at: null })).toMatchObject({ kind: null, at: null });
    expect(() => createEntry({ night: '2026-12-01', kind: 'weather' as never })).toThrow(JournalError);
    expect(() => createEntry({ night: '2026-12-01', at: 'tonight' })).toThrow(JournalError);
  });
});

describe('journal attachments', () => {
  it('stores the file under its own id, keeps the name for display, and consumes the temp file', () => {
    const e = createEntry({ night: '2026-10-06' });
    const tmp = tempUpload('png bytes');
    const a = addAttachment(e.id, { tempPath: tmp, fileName: '../../Site map.PNG', mimeType: 'image/png', size: 9 });
    expect(a.fileName).toBe('Site map.PNG');
    expect(fs.existsSync(tmp)).toBe(false);
    const found = getAttachmentFile(a.id);
    expect(found?.filePath.startsWith(path.join(JOURNAL_DIR, e.id))).toBe(true);
    expect(path.basename(found?.filePath ?? '')).toBe(`${a.id}.png`);
    expect(fs.readFileSync(found?.filePath ?? '', 'utf8')).toBe('png bytes');
    expect(listEntries()[0].attachments.map((x) => x.id)).toEqual([a.id]);
  });

  it('deletes a temp file even when the entry does not exist', () => {
    const tmp = tempUpload('x');
    expect(() => addAttachment('missing', { tempPath: tmp, fileName: 'a.txt', mimeType: 'text/plain', size: 1 })).toThrow(/not found/);
    expect(fs.existsSync(tmp)).toBe(false);
  });

  it('removes one file, or every file with its entry', () => {
    const e = createEntry({ night: '2026-10-06' });
    const a = addAttachment(e.id, { tempPath: tempUpload('a'), fileName: 'a.txt', mimeType: 'text/plain', size: 1 });
    const b = addAttachment(e.id, { tempPath: tempUpload('b'), fileName: 'b.pdf', mimeType: 'application/pdf', size: 1 });
    const aPath = getAttachmentFile(a.id)?.filePath ?? '';
    expect(deleteAttachment(a.id)).toBe(true);
    expect(fs.existsSync(aPath)).toBe(false);
    expect(getAttachmentFile(b.id)).not.toBeNull();
    expect(deleteEntry(e.id)).toBe(true);
    expect(fs.existsSync(path.join(JOURNAL_DIR, e.id))).toBe(false);
    expect(db.prepare('SELECT count(*) AS n FROM journalAttachments').get()).toEqual({ n: 0 });
  });
});

/** A row written before nights were checked against the calendar. */
function oldBadEntry(body = 'old'): string {
  const e = createEntry({ night: '2026-02-01', body });
  db.prepare('UPDATE journalEntries SET night = ? WHERE id = ?').run('2026-02-30', e.id);
  return e.id;
}

describe('nights that are not on the calendar', () => {
  it.each(['2026-13-45', '2026-02-30', '2026-02-29', '2026-04-31', '2026-00-10'])('refuses a new entry for %s', (night) => {
    expect(() => createEntry({ night, body: 'x' })).toThrow(/not a date on the calendar/);
    expect(listEntries()).toHaveLength(0);
  });

  it('takes a leap day', () => {
    expect(createEntry({ night: '2028-02-29' }).night).toBe('2028-02-29');
  });

  it('refuses to move an entry to one', () => {
    const e = createEntry({ night: '2026-10-06' });
    expect(() => updateEntry(e.id, { night: '2026-02-30' })).toThrow(/not a date on the calendar/);
    expect(listEntries()[0].night).toBe('2026-10-06');
  });

  it('leaves an old entry readable, editable, correctable and deletable', () => {
    const id = oldBadEntry();
    expect(listEntries({ night: '2026-02-30' }).map((e) => e.id)).toEqual([id]);
    expect(updateEntry(id, { body: 'edited' }).body).toBe('edited');
    // The Mac sends the whole entry back, night included, to tick a checklist line.
    expect(updateEntry(id, { night: '2026-02-30', body: 'ticked' }).body).toBe('ticked');
    expect(updateEntry(id, { night: '2026-02-28' }).night).toBe('2026-02-28');
    expect(deleteEntry(oldBadEntry())).toBe(true);
  });
});

describe('journal routes', () => {
  let server: http.Server;
  let base = '';
  let role = 'admin';

  beforeAll(async () => {
    const app = express();
    app.use(express.json());
    app.use(apiEnvelope);
    app.use((req, _res, next) => { req.id = 'test'; req.userId = 'u'; req.userRole = role as 'admin'; next(); });
    app.use('/journal', journalRouter);
    server = http.createServer(app);
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  });
  afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));
  beforeEach(() => { role = 'admin'; });

  const json = (method: string, p: string, body?: unknown) =>
    fetch(`${base}/journal${p}`, { method, headers: { 'Content-Type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) });

  it('creates, uploads, serves and deletes', async () => {
    const created = await (await json('POST', '/', { night: '2026-10-06', body: 'Clear and calm' })).json();
    const id = created.data.id as string;

    const form = new FormData();
    form.append('file', new Blob(['<html>hi</html>'], { type: 'text/html' }), 'page.html');
    const up = await fetch(`${base}/journal/${id}/attachments`, { method: 'POST', body: form });
    expect(up.status).toBe(200);
    const att = (await up.json()).data;
    expect(att).toMatchObject({ fileName: 'page.html', entryId: id });

    // An uploaded page is never served as a page.
    const file = await fetch(`${base}/journal/attachments/${att.id}`);
    expect(file.headers.get('content-type')).toBe('application/octet-stream');
    expect(file.headers.get('content-disposition')).toMatch(/^attachment;/);
    expect(await file.text()).toBe('<html>hi</html>');

    const list = await (await json('GET', '/?night=2026-10-06')).json();
    expect(list.data[0].attachments).toHaveLength(1);

    expect((await json('DELETE', `/${id}`)).status).toBe(200);
    expect((await json('GET', `/${id}`)).status).toBe(404);
  });

  it('answers an impossible night the way it answers other bad input', async () => {
    const res = await json('POST', '/', { night: '2026-13-45', body: 'x' });
    expect(res.status).toBe(422);
    expect((await res.json()).error).toMatchObject({ code: 'VALIDATION_ERROR', message: 'That night is not a date on the calendar' });
    const id = createEntry({ night: '2026-10-06' }).id;
    expect((await json('PUT', `/${id}`, { night: '2026-02-30' })).status).toBe(422);
  });

  it('serves a picture inline', async () => {
    const e = createEntry({ night: '2026-10-06' });
    const a = addAttachment(e.id, { tempPath: tempUpload('img'), fileName: 'map.png', mimeType: 'image/png', size: 3 });
    const r = await fetch(`${base}/journal/attachments/${a.id}`);
    expect(r.headers.get('content-type')).toMatch(/^image\/png/);
    expect(r.headers.get('content-disposition')).toMatch(/^inline;/);
  });

  it('refuses a bad body and a viewer writing', async () => {
    expect((await json('POST', '/', { night: 'yesterday' })).status).toBe(422);
    role = 'viewer';
    expect((await json('POST', '/', { night: '2026-10-06' })).status).toBe(403);
  });
});
