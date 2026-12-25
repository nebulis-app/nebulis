/**
 * A night has one note. Logging that night again must add the new text to it, never drop it, and the same
 * request sent twice (retry, double press, a phone resending after being offline) must not repeat it.
 */
import { describe, it, expect, beforeAll, beforeEach, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _os = require('os') as typeof import('os');
  const _path = require('path') as typeof import('path');
  const dir = _fs.mkdtempSync(_path.join(_os.tmpdir(), 'nebulis-manual-notes-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { libraryRouter } from '../../server/routes/library';
import { createNote, getNote, getNotesForObject } from '../../server/lib/notes';
import db from '../../server/lib/db';

const DATE = '2026-01-15';
let server: http.Server;
let baseUrl: string;

/** Sends what the web form and the apps send: multipart, so textarea newlines arrive as CRLF. */
async function logNight(notes: string): Promise<void> {
  const form = new FormData();
  form.append('objectName', 'M45');
  form.append('date', DATE);
  form.append('notes', notes);
  const res = await fetch(`${baseUrl}/manual-observations`, { method: 'POST', body: form });
  expect(res.status).toBe(200);
}

const storedText = () => getNote('M45', DATE)?.notes.replace(/\r\n/g, '\n');

beforeAll(async () => {
  const app = express();
  app.use(apiEnvelope);
  app.use((req, _res, next) => { req.userRole = 'admin'; next(); });
  app.use(libraryRouter);
  server = app.listen(0);
  await new Promise<void>(resolve => server.once('listening', () => resolve()));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(resolve => server.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => { db.prepare('DELETE FROM notes').run(); });

describe('POST /manual-observations notes', () => {
  it('adds a second note for the night to the first', async () => {
    await logNight('Clear sky');
    await logNight('Clouds after 11');
    expect(storedText()).toBe('Clear sky\n\nClouds after 11');
    expect(getNotesForObject('M45')).toHaveLength(1);
  });

  it('does not repeat a note that is sent again', async () => {
    await logNight('Clear sky');
    await logNight('Dew at 2.\nPacked up.');
    await logNight('Dew at 2.\nPacked up.');
    await logNight('Clear sky');
    expect(storedText()).toBe('Clear sky\n\nDew at 2.\nPacked up.');
  });

  it('keeps a short note whose words already appear inside the first', async () => {
    await logNight('Clear and windy');
    await logNight('windy');
    expect(storedText()).toBe('Clear and windy\n\nwindy');
  });

  it('fills a note that has ratings but no text, and keeps the ratings', async () => {
    createNote({ objectId: 'M45', date: DATE, rating: 4 });
    await logNight('Clear sky');
    expect(getNote('M45', DATE)).toMatchObject({ notes: 'Clear sky', rating: 4 });
  });
});
