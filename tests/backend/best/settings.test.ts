import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import http from 'http';
import fs from 'fs';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const root = `${process.cwd()}/.test-tmp`;
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(`${root}/nebulis-best-settings-`);
  process.env.DATA_DIR = dir;
  return dir;
});

import db from '../../../server/lib/db';
import { apiEnvelope } from '../../../server/middleware/apiEnvelope';
import { preferencesRouter } from '../../../server/routes/preferences';
import { DEFAULT_BEST_SETTINGS, getBestSettings, saveBestSettings } from '../../../server/lib/best/settings';
import { patchUiSettings } from '../../../server/lib/userPreferences';

let server: http.Server;
let base: string;
beforeAll(async () => {
  const app = express();
  app.use(express.json(), apiEnvelope, (req, _res, next) => {
    req.userId = String(req.headers['x-user']);
    req.userRole = req.headers['x-user'] === 'admin' ? 'admin' : 'viewer';
    next();
  });
  app.use('/preferences', preferencesRouter);
  server = http.createServer(app);
  await new Promise<void>(r => server.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(server.address() as AddressInfo).port}/preferences/best`;
});
afterAll(async () => {
  await new Promise<void>(r => server.close(() => r()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

const put = (user: string, body: unknown) =>
  fetch(base, { method: 'PUT', headers: { 'content-type': 'application/json', 'x-user': user }, body: JSON.stringify(body) });

describe('best settings', () => {
  it('starts with the defaults', () => expect(getBestSettings('nobody')).toEqual(DEFAULT_BEST_SETTINGS));

  it.each([
    [{ imaged: 'new' }, { lean: 'new' }],
    [{ imaged: 'more' }, { lean: 'started' }],
    [{ goalWeight: 'strong' }, { lean: 'started' }],
    [{ wellKnown: 'none' }, { objects: 'surprise' }],
    [{ wellKnown: 'some' }, { objects: 'famous' }],
    [{ goalsBy: 'snr', framing: 'strict', avoidMeridian: true }, { goalsBy: 'snr', framing: 'strict', avoidMeridian: true }],
    [{ moonTolerance: 'strict' }, {}],
  ])('takes over the old preferences %j', (old, expected) => {
    patchUiSettings('old', { 'planner.preferences': JSON.stringify(old) });
    expect(getBestSettings('old')).toEqual({ ...DEFAULT_BEST_SETTINGS, ...expected });
  });

  it('stops reading the old preferences once the account has saved its own', () => {
    patchUiSettings('moved', { 'planner.preferences': '{"imaged":"new"}' });
    saveBestSettings('moved', { lean: 'none' });
    expect(getBestSettings('moved').lean).toBe('none');
  });

  it('reads a corrupt row as the defaults', () => {
    saveBestSettings('broken', { quality: 'deep' });
    db.prepare("UPDATE userPreferences SET bestSettings = '{oops' WHERE userId = 'broken'").run();
    expect(getBestSettings('broken')).toEqual(DEFAULT_BEST_SETTINGS);
  });

  it('keeps accounts apart, and refuses what it does not know', async () => {
    expect((await put('a', { quality: 'deep' })).status).toBe(200);
    expect(getBestSettings('b').quality).toBe('clean');
    expect((await put('a', { quality: 'best' })).status).toBe(422);
    expect((await put('a', { qualty: 'quick' })).status).toBe(422);
    expect(getBestSettings('a').quality).toBe('deep');
  });

  it('has one answer about stacked hours, set by an admin', async () => {
    expect((await put('a', { countStacked: true, lean: 'new' })).status).toBe(403);
    expect(getBestSettings('a')).toMatchObject({ countStacked: false, lean: 'none' });
    expect((await put('admin', { countStacked: true })).status).toBe(200);
    expect(getBestSettings('b').countStacked).toBe(true);
    const got = await (await fetch(base, { headers: { 'x-user': 'b' } })).json();
    expect(got.data).toMatchObject({ isDefault: false, settings: { countStacked: true } });
  });
});
