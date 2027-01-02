/** How hard an alert may interrupt an iPhone, where a tap on it lands, and the clock the phone reads times in. */
import { describe, it, expect, beforeAll, afterAll, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';
import express from 'express';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-alerturgency-test-'));
  process.env.DATA_DIR = dir;
  process.env.NEBULIS_PHONE_ALERTS = '1';
  return dir;
});

import fs from 'fs';
import { apiEnvelope } from '../../server/middleware/apiEnvelope';
import { alertsRouter } from '../../server/routes/alerts';
import { alertLevel, alertLink, buildDeviceRequest } from '../../server/lib/alerts/delivery';
import { formatAlert } from '../../server/lib/alerts/messages';
import { getAlertDevice } from '../../server/lib/alerts/store';
import { ALERT_LANGUAGES, NO_ALERT_DETAILS, type AlertDevice, type AlertEvent } from '../../server/lib/alerts/types';

const AT = '2026-12-31T23:00:00.000Z';
const TZ = 'America/New_York';
const ev = <T extends AlertEvent['type']>(type: T, data: object) => ({ type, occurredAt: AT, data }) as unknown as AlertEvent;
const one = { objectId: 'NGC 7000 & co', name: 'North America', isNew: false };
const two = { objectId: 'M31', name: 'M31', isNew: false };
const imp = (objects: object[]) => ({ source: 'telescope', telescopeName: 'Seestar', newFiles: 3, objects, sessions: [], manual: false, error: null });
const night = { objectId: 'NGC 7000 & co', objectName: 'North America', night: '2026-12-31' };
const clear = {
  siteName: 'Backyard', night: '2026-12-31', timeZone: TZ, clearHours: 8.5, darkHours: 11, longestStart: '2027-01-01T02:00:00Z',
  longestEnd: '2027-01-01T10:27:00Z', maxCloudCover: 30, seeing: 4, moonIllumination: 46, moonDownHours: 3, moonRise: '2027-01-01T05:27:00Z', moonSet: null,
};

let app: http.Server;
let base: string;

beforeAll(async () => {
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
  await new Promise<void>(resolve => app.close(() => resolve()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

async function send(method: string, path: string, body: unknown) {
  const res = await fetch(`${base}/alerts${path}`, { method, headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  return { status: res.status, data: ((await res.json()) as { data: { id: string; details: Record<string, unknown> } }).data };
}

const URGENT: [string, AlertEvent][] = [
  ['watchdog problem', ev('night.watchdog', { ...night, kind: 'problem', problem: 'soft' })],
  ['ASIAIR problem', ev('asiair.trouble', { kind: 'problem' })],
  ['imaging stopped', ev('imaging.stalled', { telescopeName: 'Seestar' })],
  ['storage low', ev('storage.low', { telescopeName: 'Seestar' })],
  ['battery low', ev('battery.low', {})],
  ['dew with the heater off', ev('night.dew', { heaterOffOn: 'Seestar' })],
];
const QUIET: [string, AlertEvent][] = [
  ['poor night', ev('night.poor', night)],
  ['update', ev('update.available', {})],
  ['watchdog recovered', ev('night.watchdog', { ...night, kind: 'recovered', problem: 'soft' })],
  ['ASIAIR recovered', ev('asiair.trouble', { kind: 'recovered' })],
];
const NORMAL: [string, AlertEvent][] = [
  ['dew with no heater report', ev('night.dew', {})],
  ['clear night', ev('night.clear', clear)],
  ['clouds', ev('clouds.arriving', {})],
  ['frames dropping', ev('frames.dropping', {})],
  ['import', ev('import.finished', imp([one]))],
  ['test', ev('test', {})],
];

describe('how hard an alert may interrupt', () => {
  it.each(URGENT)('breaks through a Focus only when the phone allows it: %s', (_what, event) => {
    expect(alertLevel(event, true)).toBe('time-sensitive');
    expect(alertLevel(event, false)).toBe('active');
  });

  it.each(QUIET)('waits quietly in the list: %s', (_what, event) => {
    expect(alertLevel(event, true)).toBe('passive');
    expect(alertLevel(event, false)).toBe('passive');
  });

  it.each(NORMAL)('is an ordinary alert: %s', (_what, event) => {
    expect(alertLevel(event, true)).toBe('active');
  });
});

const ID = 'NGC%207000%20%26%20co';
const LINKS: [string, AlertEvent, string | undefined][] = [
  ['watchdog', ev('night.watchdog', { ...night, kind: 'problem' }), `nebulis://library?object=${ID}&night=2026-12-31`],
  ['poor night', ev('night.poor', night), `nebulis://library?object=${ID}&night=2026-12-31`],
  ['goal reached', ev('goal.reached', night), `nebulis://library?object=${ID}`],
  ['import of one object', ev('import.finished', imp([one])), `nebulis://library?object=${ID}`],
  ['import of two', ev('import.finished', imp([one, two])), 'nebulis://library'],
  ['import of none', ev('import.finished', imp([])), 'nebulis://library'],
  ['import failed', ev('import.failed', imp([])), 'nebulis://settings'],
  ['imaging stopped', ev('imaging.stalled', { telescopeName: 'Seestar' }), 'nebulis://control'],
  ['frames dropping', ev('frames.dropping', {}), 'nebulis://control'],
  ['clouds', ev('clouds.arriving', {}), 'nebulis://control'],
  ['storage', ev('storage.low', {}), 'nebulis://control'],
  ['battery', ev('battery.low', {}), 'nebulis://control'],
  ['ASIAIR', ev('asiair.trouble', {}), 'nebulis://library'],
  ['calibration', ev('calibration.missing', {}), 'nebulis://library'],
  ['clear night', ev('night.clear', clear), 'nebulis://sky'],
  ['dew', ev('night.dew', {}), 'nebulis://sky'],
  ['ISS pass', ev('iss.pass', {}), 'nebulis://sky'],
  ['goal close', ev('goal.close', {}), 'nebulis://planner'],
  ['update', ev('update.available', {}), 'nebulis://settings'],
  ['test', ev('test', {}), undefined],
];

describe('where a tap lands', () => {
  it.each(LINKS)('%s', (_what, event, link) => {
    expect(alertLink(event, NO_ALERT_DETAILS)).toBe(link);
  });

  // The relay refuses a link over 200 characters, and with it the whole alert. Each Cyrillic letter costs six.
  it('opens the Library when an object id is too long to link to', () => {
    const objectId = 'ТуманностьКонскаяГоловаОрионаИПламя';
    expect(alertLink(ev('night.watchdog', { ...night, objectId, kind: 'problem', problem: 'soft' }), NO_ALERT_DETAILS)).toBe('nebulis://library');
    expect(alertLink(ev('goal.reached', { objectId }), NO_ALERT_DETAILS)).toBe('nebulis://library');
  });

  it('opens the planner for a clear night that names the plan', () => {
    expect(alertLink(ev('night.clear', clear), { ...NO_ALERT_DETAILS, plan: true })).toBe('nebulis://planner');
  });

  it('sends the link and, for more or less than an ordinary alert, the level', () => {
    const device = { platform: 'ios', token: 'ab', apnsEnv: 'sandbox', credential: 'c', details: { ...NO_ALERT_DETAILS, timeSensitive: true } } as unknown as AlertDevice;
    const sent = (event: AlertEvent) => JSON.parse(buildDeviceRequest(device, event, { title: 't', body: 'b', tags: [], url: null }).body);
    expect(sent(ev('imaging.stalled', { telescopeName: 'Seestar' }))).toMatchObject({ level: 'time-sensitive', link: 'nebulis://control' });
    expect(sent(ev('update.available', {}))).toMatchObject({ level: 'passive' });
    expect('level' in sent(ev('clouds.arriving', {}))).toBe(false);
  });
});

describe('what a phone chooses', () => {
  const body = { token: 'ab'.repeat(32), env: 'sandbox', credential: 'v1.x', name: 'Phone' };

  it('starts with Time Sensitive off and a 24-hour clock', async () => {
    const made = await send('POST', '/devices', body);
    expect(made.data.details).toMatchObject({ timeSensitive: false, clock24: true });
  });

  it('keeps the clock the phone reports, and the other choices when it registers again', async () => {
    const id = (await send('POST', '/devices', { ...body, uses24Hour: false })).data.id;
    expect(getAlertDevice(id)!.details.clock24).toBe(false);
    await send('PUT', `/devices/${id}`, { details: { timeSensitive: true, dew: true } });
    await send('POST', '/devices', body);
    expect(getAlertDevice(id)!.details).toMatchObject({ clock24: false, timeSensitive: true, dew: true });
    await send('POST', '/devices', { ...body, uses24Hour: true });
    expect(getAlertDevice(id)!.details).toMatchObject({ clock24: true, timeSensitive: true, dew: true });
  });
});

describe('a phone on a 12-hour clock', () => {
  it('reads times with AM and PM', () => {
    expect(formatAlert(ev('night.clear', clear), 'en', { clock24: false }).title).toBe('Clear from 9:00 PM to 5:27 AM');
    expect(formatAlert(ev('night.clear', clear), 'en', { clock24: false }).body).toContain('12:27 AM');
    const transit = { siteName: 'Backyard', timeZone: TZ, body: 'moon', time: '2027-01-01T21:14:56.0Z', durationSec: 0.8, distanceKm: 9, bearingDeg: 90, siteInBand: true, stage: 'final' };
    expect(formatAlert(ev('iss.transit', transit), 'en', { clock24: false }).title).toBe('ISS crosses the Moon at 4:14:56 PM');
  });

  it.each(ALERT_LANGUAGES)('keeps the clear-night title short in %s', lang => {
    const late = { ...clear, longestStart: '2027-01-01T03:00:00Z', longestEnd: '2027-01-01T15:00:00Z' };
    const { title } = formatAlert(ev('night.clear', late), lang, { clock24: false });
    expect(title.length, title).toBeLessThanOrEqual(56);
    expect(title).toContain('10:00 PM');
    expect(title).not.toMatch(/[\u00a0\u202f]/);
  });
});
