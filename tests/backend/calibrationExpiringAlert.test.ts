import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-calibration-expiring-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { _setRetryDelayForTests } from '../../server/lib/alerts/delivery';
import { decideCalibrationExpiring, runCalibrationExpiringAlert, type AgingSet } from '../../server/lib/alerts/calibrationExpiring';
import { formatAlert } from '../../server/lib/alerts/messages';
import { createAlertChannel, deleteAlertChannel, listAlertChannels, setAlertConfig, setAlertState } from '../../server/lib/alerts/store';
import { createSite, setActiveSite } from '../../server/lib/observingSites';
import type { AlertEventType } from '../../server/lib/alerts/types';

const DAY = 86_400_000;
const NOW = Date.parse('2026-11-28T00:00:00Z');

function set(id: string, expiresInDays: number, over: Partial<AgingSet> = {}): AgingSet {
  const expiresAt = new Date(NOW + expiresInDays * DAY).toISOString();
  return {
    id, kind: 'dark', camera: 'ZWO ASI2600MM Pro', telescope: 'RedCat 51', exposureSec: 120, gain: 100, binning: 1, sensorTempC: -10,
    fileCount: 30, capturedAt: new Date(NOW + (expiresInDays - 180) * DAY).toISOString(), expiresAt, ...over,
  };
}

describe('decideCalibrationExpiring', () => {
  it('announces a set entering its last two weeks, once, then once more when it expires', () => {
    const a = set('a', 9.5);
    const first = decideCalibrationExpiring([a], {}, NOW);
    expect(first.send).toMatchObject([{ stage: 'soon', days: 10 }]);
    expect(decideCalibrationExpiring([a], first.announced, NOW + DAY).send).toEqual([]);
    const expired = decideCalibrationExpiring([a], first.announced, NOW + 11 * DAY);
    expect(expired.send).toMatchObject([{ stage: 'expired', days: 1 }]);
    expect(decideCalibrationExpiring([a], expired.announced, NOW + 12 * DAY).send).toEqual([]);
  });

  it('says nothing about a set far from its date', () => {
    expect(decideCalibrationExpiring([set('a', 40)], {}, NOW)).toEqual({ send: [], announced: {} });
  });

  it('leaves out a set a newer one with the same settings replaces', () => {
    const old = set('old', 3);
    const fresh = set('new', 170, { sensorTempC: -9.5 });
    expect(decideCalibrationExpiring([old, fresh], {}, NOW).send).toEqual([]);
    // Another temperature is another set to shoot.
    expect(decideCalibrationExpiring([old, set('warm', 170, { sensorTempC: 0 })], {}, NOW).send).toHaveLength(1);
  });

  it('on the first check, notes the sets long expired without sending them', () => {
    const first = decideCalibrationExpiring([set('long', -60), set('soon', 5)], null, NOW);
    expect(first.send.map(s => s.stage)).toEqual(['soon']);
    expect(first.announced).toEqual({ long: 'expired', soon: 'soon' });
  });

  it('sends what expired before what expires next', () => {
    const { send } = decideCalibrationExpiring([set('soon', 5), set('gone', -2, { kind: 'bias', exposureSec: 0 })], {}, NOW);
    expect(send.map(s => s.stage)).toEqual(['expired', 'soon']);
  });
});

describe('the message', () => {
  const base = { camera: 'ZWO ASI2600MM Pro', telescope: 'RedCat 51', exposureSec: 120, gain: 100, binning: 1, sensorTempC: -10, fileCount: 30, capturedAt: '2026-06-08T00:00:00Z', expiresAt: '2026-12-08T00:00:00Z' };
  it('lists each set with its settings and how long it has left', () => {
    const m = formatAlert({ type: 'calibration.expiring', occurredAt: '2026-11-28T00:00:00Z', data: { sets: [
      { ...base, kind: 'dark', stage: 'soon', days: 10 },
      { ...base, kind: 'bias', exposureSec: 0.001, sensorTempC: null, telescope: null, stage: 'expired', days: 3 },
    ] } }, 'en');
    expect(m.title).toBe('Darks or bias to shoot again');
    expect(m.body).toBe('Darks: 120 s, gain 100, -10 °C, ZWO ASI2600MM Pro, 30 files (RedCat 51): expire in 10 days (December 8)\nBias: gain 100, ZWO ASI2600MM Pro, 30 files: expired 3 days ago');
  });

  it('names the one kind in the title, in French too', () => {
    const m = formatAlert({ type: 'calibration.expiring', occurredAt: '2026-11-28T00:00:00Z', data: { sets: [{ ...base, kind: 'dark', stage: 'soon', days: 1 }] } }, 'fr');
    expect(m.title).toBe('Darks à refaire');
    expect(m.body).toContain('expirent demain');
  });
});

describe('the daily check', () => {
  let receiver: http.Server;
  let url: string;
  let received: Record<string, unknown>[] = [];
  const channel = (events: AlertEventType[]) => createAlertChannel({ name: 'hook', kind: 'webhook', url, events });
  const EVENING = new Date(NOW); // 18:00 in Chicago, after the 17:00 check

  beforeAll(async () => {
    _setRetryDelayForTests(5);
    receiver = http.createServer((req, res) => {
      let body = '';
      req.on('data', c => { body += c; });
      req.on('end', () => { received.push(JSON.parse(body || '{}')); res.end(); });
    });
    await new Promise<void>(r => receiver.listen(0, '127.0.0.1', r));
    url = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}/hook`;
  });
  afterAll(async () => {
    await new Promise<void>(r => receiver.close(() => r()));
    fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
  });
  beforeEach(() => {
    received = [];
    for (const c of listAlertChannels()) deleteAlertChannel(c.id);
    setAlertState('calibration.expiring.lastDay', null);
    setAlertState('calibration.expiring.announced', null);
    setAlertConfig({ clearNight: { checkTime: '17:00' } });
    setActiveSite(createSite({ name: 'Backyard', latitude: 41.9, longitude: -87.6, timezone: 'America/Chicago' }).id);
  });

  it('is off until a channel picks it', async () => {
    channel(['night.clear']);
    expect(await runCalibrationExpiringAlert(EVENING, () => [set('a', 5)])).toBe(0);
  });

  it('sends once a day, and a set only once per stage', async () => {
    channel(['calibration.expiring']);
    expect(await runCalibrationExpiringAlert(EVENING, () => [set('a', 5)])).toBe(1);
    expect(received[0]).toMatchObject({ event: 'calibration.expiring', title: 'Darks to shoot again' });
    expect(await runCalibrationExpiringAlert(new Date(NOW + 3600_000), () => [set('a', 5), set('b', 4)])).toBe(0);
    // The next evening: only the new one.
    expect(await runCalibrationExpiringAlert(new Date(NOW + DAY), () => [set('a', 5), set('b', 4)])).toBe(1);
    expect(received[1]!.message).not.toContain('\n');
    expect(await runCalibrationExpiringAlert(new Date(NOW + 2 * DAY), () => [set('a', 5), set('b', 4)])).toBe(0);
  });
});
