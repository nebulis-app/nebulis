/** The buttons under an iPhone alert, and "not tonight": which alerts have them, and what a muted phone stops getting. */
import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-alertmute-test-'));
  process.env.DATA_DIR = dir;
  process.env.NEBULIS_PHONE_ALERTS = '1';
  return dir;
});
// A site in Iowa, so the end of the night is not wherever these tests happen to run.
vi.mock('../../server/lib/siteTimeZone.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../server/lib/siteTimeZone.js')>()),
  activeSiteTimeZone: () => 'America/Chicago',
}));

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { alertsRouter } from '../../server/routes/alerts';
import { sendToDevice } from '../../server/lib/alerts/delivery';
import { alertCategory, isMuted, muteForTonight, muteKey } from '../../server/lib/alerts/mute';
import { getAlertDevice } from '../../server/lib/alerts/store';
import type { AlertEvent } from '../../server/lib/alerts/types';

/** 23:00 on December 31 in Chicago, and the small hours after it. */
const EVENING = new Date('2027-01-01T05:00:00Z');
const SMALL_HOURS = new Date('2027-01-01T08:00:00Z');
const MORNING = '2027-01-01T13:00:00.000Z';
const ev = <T extends AlertEvent['type']>(type: T, data: object) => ({ type, occurredAt: EVENING.toISOString(), data }) as unknown as AlertEvent;
const stalled = ev('imaging.stalled', { telescopeName: 'Garden Seestar', target: 'M42', minutes: 7, frames: 80 });
const battery = ev('battery.low', { telescopeName: 'Garden Seestar', percent: 10, minutesLeft: null });
const other = ev('battery.low', { telescopeName: 'Field Seestar', percent: 10, minutesLeft: null });
const clear = ev('night.clear', {
  siteName: 'Backyard', night: '2026-12-31', timeZone: 'America/Chicago', clearHours: 8, darkHours: 11, longestStart: '2027-01-01T02:00:00Z',
  longestEnd: '2027-01-01T10:00:00Z', maxCloudCover: 30, seeing: 4, moonIllumination: 46, moonDownHours: 3, moonRise: null, moonSet: null,
});

let app: http.Server;
let relay: http.Server;
let base: string;
let relayCalls: Record<string, unknown>[] = [];
let id: string;

beforeAll(async () => {
  relay = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { relayCalls.push(JSON.parse(body || '{}')); res.end(JSON.stringify({ ok: true })); });
  });
  await new Promise<void>(resolve => relay.listen(0, '127.0.0.1', resolve));
  process.env.NEBULIS_PUSH_RELAY_URL = `http://127.0.0.1:${(relay.address() as AddressInfo).port}`;
  const server = express();
  server.use(express.json());
  server.use(apiEnvelope);
  server.use((req, _res, next) => { (req as unknown as { userRole: string }).userRole = 'admin'; next(); });
  server.use('/alerts', alertsRouter);
  app = http.createServer(server);
  await new Promise<void>(resolve => app.listen(0, '127.0.0.1', resolve));
  base = `http://127.0.0.1:${(app.address() as AddressInfo).port}`;
});

afterAll(async () => {
  delete process.env.NEBULIS_PUSH_RELAY_URL;
  await new Promise<void>(resolve => app.close(() => resolve()));
  await new Promise<void>(resolve => relay.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

async function call(method: string, path: string, body?: unknown) {
  const res = await fetch(`${base}/alerts${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: body ? JSON.stringify(body) : undefined });
  return { status: res.status, data: ((await res.json()) as { data: { id?: string; until?: string } }).data };
}

beforeEach(async () => {
  if (id) await call('DELETE', `/devices/${id}`);
  id = (await call('POST', '/devices', { token: 'ab'.repeat(32), env: 'sandbox', credential: 'v1.x', name: 'Phone' })).data.id!;
  relayCalls = [];
});

describe('which alerts have buttons', () => {
  it('is the clear night and the trouble that can be muted', () => {
    expect(alertCategory(ev('night.clear', {}))).toBe('nebulis.clear');
    for (const type of ['night.watchdog', 'asiair.trouble', 'imaging.stalled', 'storage.low', 'battery.low'] as const) {
      expect(alertCategory(ev(type, {})), type).toBe('nebulis.trouble');
    }
    for (const type of ['night.dew', 'import.finished', 'goal.reached', 'test'] as const) expect(alertCategory(ev(type, {})), type).toBeUndefined();
  });

  // Muting on good news would hide the next real problem.
  it('leaves "back to normal" without any', () => {
    expect(alertCategory(ev('night.watchdog', { kind: 'recovered' }))).toBeUndefined();
    expect(alertCategory(ev('asiair.trouble', { kind: 'recovered' }))).toBeUndefined();
  });

  it('mutes trouble by what it is about', () => {
    expect(muteKey(clear)).toBe('evening');
    expect(muteKey(stalled)).toMatch(/^m:[0-9a-f]{16}$/);
    expect(muteKey(stalled)).toBe(muteKey(battery));
    expect(muteKey(other)).not.toBe(muteKey(battery));
    expect(muteKey(ev('night.watchdog', { objectName: 'M42' }))).not.toBe(muteKey(ev('night.watchdog', { objectName: 'M31' })));
    expect(muteKey(ev('import.finished', {}))).toBeUndefined();
  });

  it('are named to the relay with the key that mutes them', async () => {
    await sendToDevice(getAlertDevice(id)!, stalled);
    expect(relayCalls[0]).toMatchObject({ category: 'nebulis.trouble', muteKey: muteKey(stalled) });
    await sendToDevice(getAlertDevice(id)!, ev('update.available', { latestVersion: '9', currentVersion: '1', notesUrl: null }));
    expect('category' in relayCalls[1]!).toBe(false);
    expect('muteKey' in relayCalls[1]!).toBe(false);
  });
});

describe('muting for tonight', () => {
  it('lasts until 7 in the morning at the site, from the evening or the small hours', () => {
    expect(muteForTonight(id, 'evening', EVENING)).toBe(MORNING);
    expect(muteForTonight(id, 'evening', SMALL_HOURS)).toBe(MORNING);
    expect(isMuted(id, clear, new Date('2027-01-01T12:59:00Z'))).toBe(true);
    expect(isMuted(id, clear, new Date(MORNING))).toBe(false);
  });

  it('stops the evening\'s alerts for the night, and nothing that is trouble', () => {
    muteForTonight(id, 'evening', EVENING);
    for (const type of ['night.clear', 'night.dew', 'goal.close', 'calibration.missing'] as const) {
      expect(isMuted(id, ev(type, {}), EVENING), type).toBe(true);
    }
    expect(isMuted(id, stalled, EVENING)).toBe(false);
    expect(isMuted('another-phone', clear, EVENING)).toBe(false);
  });

  it('stops trouble with the muted thing only, and never a test', () => {
    muteForTonight(id, muteKey(stalled)!, EVENING);
    expect(isMuted(id, battery, EVENING)).toBe(true);
    expect(isMuted(id, other, EVENING)).toBe(false);
    expect(isMuted(id, clear, EVENING)).toBe(false);
    muteForTonight(id, 'evening', EVENING);
    expect(isMuted(id, ev('test', {}), EVENING)).toBe(false);
  });

  it('is asked for by the phone, which is told when it ends', async () => {
    const res = await call('POST', `/devices/${id}/mute`, { key: muteKey(stalled) });
    expect(res.status).toBe(200);
    expect(Date.parse(res.data.until!)).toBeGreaterThan(Date.now());
    const sent = await sendToDevice(getAlertDevice(id)!, stalled);
    expect(sent.ok).toBe(true);
    expect(relayCalls).toHaveLength(0);
    await sendToDevice(getAlertDevice(id)!, other);
    expect(relayCalls).toHaveLength(1);
  });

  // A press made away from the server is sent later; the night it was for is the site's night of the press.
  it('counts from when the button was pressed, on the site\'s clock', () => {
    const nextEvening = new Date('2027-01-02T01:00:00Z');
    expect(muteForTonight(id, 'evening', nextEvening, EVENING)).toBe(MORNING);
    expect(isMuted(id, clear, nextEvening)).toBe(false);
    expect(muteForTonight(id, 'evening', SMALL_HOURS, EVENING)).toBe(MORNING);
    expect(isMuted(id, clear, SMALL_HOURS)).toBe(true);
  });

  it('does not end a mute that is running when an old press arrives', () => {
    const nextEvening = new Date('2027-01-02T01:00:00Z');
    muteForTonight(id, 'evening', nextEvening);
    muteForTonight(id, 'evening', nextEvening, EVENING);
    expect(isMuted(id, clear, nextEvening)).toBe(true);
  });

  it('takes the time of the press from the phone, and never one in the future', async () => {
    const old = await call('POST', `/devices/${id}/mute`, { key: 'evening', pressedAt: '2020-01-01T02:00:00Z' });
    expect(Date.parse(old.data.until!)).toBeLessThan(Date.now());
    expect(isMuted(id, clear, new Date())).toBe(false);
    const ahead = await call('POST', `/devices/${id}/mute`, { key: 'evening', pressedAt: '2099-01-01T02:00:00Z' });
    expect(Date.parse(ahead.data.until!) - Date.now()).toBeLessThan(25 * 3_600_000);
    expect((await call('POST', `/devices/${id}/mute`, { key: 'evening', pressedAt: null })).status).toBe(200);
    expect((await call('POST', `/devices/${id}/mute`, { key: 'evening', pressedAt: 'last night' })).status).toBe(422);
  });

  it('does not stop a sample someone asks to see', async () => {
    muteForTonight(id, 'evening', new Date());
    await sendToDevice(getAlertDevice(id)!, clear, { evenIfMuted: true });
    expect(relayCalls).toHaveLength(1);
  });

  it('refuses an unknown phone and a key that is not one', async () => {
    expect((await call('POST', '/devices/nope/mute', { key: 'evening' })).status).toBe(404);
    for (const body of [{}, { key: '' }, { key: 'a b' }, { key: 'x'.repeat(65) }]) {
      expect((await call('POST', `/devices/${id}/mute`, body)).status).toBe(422);
    }
  });

  it('is forgotten with the phone', async () => {
    muteForTonight(id, 'evening', new Date());
    await call('DELETE', `/devices/${id}`);
    expect(isMuted(id, clear, new Date())).toBe(false);
  });
});
