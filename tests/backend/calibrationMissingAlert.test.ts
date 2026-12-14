import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-calibration-missing-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { _setRetryDelayForTests } from '../../server/lib/alerts/delivery';
import { _resetCalibrationMissingForTests, missingCalibrationFor, runCalibrationMissingAlert, type CalibrationMissingSources, type PlannedTarget } from '../../server/lib/alerts/calibrationMissing';
import { formatAlert } from '../../server/lib/alerts/messages';
import { createAlertChannel, deleteAlertChannel, listAlertChannels, setAlertConfig, setAlertState } from '../../server/lib/alerts/store';
import { createSite, setActiveSite } from '../../server/lib/observingSites';
import type { AlertEventType, CalibrationMissingAlertData } from '../../server/lib/alerts/types';
import type { PlanGroup } from '../../server/lib/library/stackingExport';
import type { MatchIssue } from '../../server/lib/stackingMatch';

let receiver: http.Server;
let base: string;
let received: { url: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  _setRetryDelayForTests(5);
  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      received.push({ url: req.url ?? '', body: JSON.parse(body || '{}') });
      res.statusCode = 200;
      res.end();
    });
  });
  await new Promise<void>(r => receiver.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(r => receiver.close(() => r()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

/** One group of lights as the stacking plan gives it, with the holes `codes` left in its calibration. */
function group(night: string, filter: string | null, codes: MatchIssue['code'][], over: Partial<PlanGroup> = {}): PlanGroup {
  return {
    id: `${night}|${filter}`, night, filter, exposureSec: 300, gain: 100, offset: 50, binning: 1, sensorTempC: -10,
    camera: 'ZWO ASI2600MM Pro', telescope: 'RedCat 51', focalLengthMm: 250, cameraAngleDeg: 90,
    precalibrated: false, frames: 40, kept: 40, bytes: 0,
    dark: null, flat: null, flatDark: null, bias: null,
    issues: codes.map(code => ({ code, severity: 'error' as const })),
    ...over,
  } as unknown as PlanGroup;
}

/** NGC 7000 last imaged on 2026-11-20 through Ha (no dark) and OIII (no flat); M31 never imaged. */
function sources(planned: PlannedTarget[]): CalibrationMissingSources {
  return {
    planned: () => planned,
    lastNight: id => (id === 'NGC7000' ? '2026-11-20' : null),
    groups: async () => [group('2026-11-20', 'Ha', ['no_dark']), group('2026-11-20', 'OIII', ['no_flat'])],
    // Stands in for the filter aliases: "H-alpha" is the same filter as "Ha".
    normalizeFilter: f => (f === 'H-alpha' ? 'Ha' : f),
  };
}

describe('what tonight is missing', () => {
  it('takes the settings of each target\'s last imaged night, and leaves out a target never imaged', async () => {
    const sets = await missingCalibrationFor(
      [{ objectId: 'NGC7000', objectName: 'NGC 7000', filter: null }, { objectId: 'M31', objectName: 'M31', filter: null }],
      sources([]),
    );
    expect(sets.map(s => [s.kind, s.filter, s.exposureSec, s.sensorTempC, s.objects])).toEqual([
      ['dark', null, 300, -10, ['NGC 7000']],
      ['flat', 'OIII', null, null, ['NGC 7000']],
    ]);
  });

  it('checks only the filter planned, when the plan names one', async () => {
    const sets = await missingCalibrationFor([{ objectId: 'NGC7000', objectName: 'NGC 7000', filter: 'Ha' }], sources([]));
    expect(sets.map(s => s.kind)).toEqual(['dark']);
  });

  it('matches the planned filter through the aliases and in any case, as the frames\' filter is', async () => {
    for (const filter of ['H-alpha', 'ha', ' HA ']) {
      const sets = await missingCalibrationFor([{ objectId: 'NGC7000', objectName: 'NGC 7000', filter }], sources([]));
      expect(sets.map(s => s.kind), filter).toEqual(['dark']);
    }
  });

  it('finds nothing when the last night was complete', async () => {
    const complete: CalibrationMissingSources = { ...sources([]), groups: async () => [group('2026-11-20', 'Ha', [])] };
    expect(await missingCalibrationFor([{ objectId: 'NGC7000', objectName: 'NGC 7000', filter: null }], complete)).toEqual([]);
  });
});

describe('the evening check', () => {
  const channel = (events: AlertEventType[], name = 'hook') =>
    createAlertChannel({ name, kind: 'webhook', url: `${base}/${name}`, events });
  /** 16:00 and 18:00 in Chicago on the 27th: before and after the 17:00 evening check. */
  const BEFORE = new Date('2026-11-27T22:00:00Z');
  const EVENING = new Date('2026-11-28T00:00:00Z');
  const tonight = [{ objectId: 'NGC7000', objectName: 'NGC 7000', filter: null }];

  beforeEach(() => {
    _resetCalibrationMissingForTests();
    received = [];
    for (const c of listAlertChannels()) deleteAlertChannel(c.id);
    setAlertState('calibration.missing.lastNight', null);
    setAlertConfig({ clearNight: { checkTime: '17:00' } });
    setActiveSite(createSite({ name: 'Backyard', latitude: 41.9, longitude: -87.6, timezone: 'America/Chicago' }).id);
  });

  it('is off by default: a new channel does not get it', async () => {
    channel(['night.clear', 'import.finished', 'import.failed']);
    expect(await runCalibrationMissingAlert(EVENING, sources(tonight))).toBe(0);
    expect(received).toEqual([]);
  });

  it('sends what is missing once, at the evening check', async () => {
    channel(['calibration.missing']);
    expect(await runCalibrationMissingAlert(BEFORE, sources(tonight))).toBe(0);
    expect(await runCalibrationMissingAlert(EVENING, sources(tonight))).toBe(1);
    expect(received[0]!.body).toMatchObject({
      event: 'calibration.missing',
      title: 'Calibration missing for NGC 7000 tonight',
      message: 'Darks: 300 s, gain 100, offset 50, -10 °C, ZWO ASI2600MM Pro (for NGC 7000)\nFlats: OIII, 90°, RedCat 51, ZWO ASI2600MM Pro (for NGC 7000)',
    });
    expect(await runCalibrationMissingAlert(new Date(EVENING.getTime() + 3600_000), sources(tonight))).toBe(0);
    expect(received).toHaveLength(1);
  });

  it('counts the night as checked only once the check is done: a failed one is tried again later that night', async () => {
    channel(['calibration.missing']);
    let fail = true;
    const flaky: CalibrationMissingSources = {
      ...sources(tonight),
      groups: async (objectId, night) => {
        if (fail) throw new Error('library unavailable');
        return sources(tonight).groups(objectId, night);
      },
    };
    await expect(runCalibrationMissingAlert(EVENING, flaky)).rejects.toThrow('library unavailable');
    fail = false;
    // Not straight away: the next minute would read the library again for nothing.
    expect(await runCalibrationMissingAlert(new Date(EVENING.getTime() + 60_000), flaky)).toBe(0);
    expect(received).toEqual([]);
    // A quarter of an hour later it is tried again, and sends.
    expect(await runCalibrationMissingAlert(new Date(EVENING.getTime() + 15 * 60_000), flaky)).toBe(1);
    expect(received).toHaveLength(1);
    expect(await runCalibrationMissingAlert(new Date(EVENING.getTime() + 30 * 60_000), flaky)).toBe(0);
  });

  it('says nothing on a night with nothing planned', async () => {
    channel(['calibration.missing']);
    expect(await runCalibrationMissingAlert(EVENING, sources([]))).toBe(0);
    expect(received).toEqual([]);
  });
});

describe('the message', () => {
  const data: CalibrationMissingAlertData = {
    siteName: 'Backyard', night: '2026-11-27', timeZone: 'America/Chicago',
    sets: [
      { kind: 'flatCalibration', camera: 'ZWO ASI2600MM Pro', telescope: null, binning: 2, exposureSec: 1.5, gain: 100, offset: null, sensorTempC: null, filter: null, cameraAngleDeg: null, objects: ['NGC 7000', 'IC 5070'] },
    ],
  };

  it('names every target that needs a set, in each language', () => {
    for (const lang of ['en', 'fr', 'de', 'es', 'nl', 'it', 'pl', 'pt'] as const) {
      const m = formatAlert({ type: 'calibration.missing', occurredAt: '2026-11-28T00:00:00Z', data }, lang);
      expect(m.body).toContain('1.5 s');
      expect(m.body).toContain('NGC 7000, IC 5070');
      expect(m.body).toContain('bin 2');
    }
    expect(formatAlert({ type: 'calibration.missing', occurredAt: '2026-11-28T00:00:00Z', data }, 'en').title).toBe('Calibration missing for tonight');
  });
});
