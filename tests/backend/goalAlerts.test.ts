import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-goalalerts-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { _setRetryDelayForTests } from '../../server/lib/alerts/delivery';
import {
  decideGoalsReached, goalsWithinReach, hoursUpTonight, runGoalAlerts, _resetGoalAlertsForTests, type GoalAlertSources, type GoalSnapshot,
} from '../../server/lib/alerts/goalAlerts';
import type { ForecastHour } from '../../server/lib/forecastCache';
import { formatAlert } from '../../server/lib/alerts/messages';
import { createAlertChannel, deleteAlertChannel, listAlertChannels, setAlertConfig, setAlertState } from '../../server/lib/alerts/store';
import { createSite, getActiveSite, setActiveSite } from '../../server/lib/observingSites';
import type { AlertEventType } from '../../server/lib/alerts/types';
import type { ObjectIntegrationProgress } from '../../server/lib/library/integration';

const H = 3600;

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

/** One object, one filter: `done` hours of a `goal` hour goal. */
function progress(done: number, goal = 10, objectId = 'NGC891', filter: string | null = 'D1'): ObjectIntegrationProgress {
  const remainingSec = Math.max(0, goal * H - done * H);
  return { objectId, filters: [{ filter, goalSec: goal * H, exposureSec: done * H, remainingSec }], complete: remainingSec === 0 };
}

describe('deciding when a goal is reached', () => {
  it('announces nothing on the first look, so turning the alert on does not list every goal already met', () => {
    const { reached, snapshot } = decideGoalsReached(null, [progress(12)]);
    expect(reached).toEqual([]);
    expect(snapshot['NGC891|D1']).toEqual({ goalSec: 10 * H, reached: true, announced: false });
  });

  it('announces a goal once, when it goes from short to reached', () => {
    const first = decideGoalsReached(null, [progress(8)]);
    const second = decideGoalsReached(first.snapshot, [progress(10.2)]);
    expect(second.reached).toEqual([{ objectId: 'NGC891', filters: [{ filter: 'D1', goalSec: 10 * H, exposureSec: 10.2 * H }], complete: true }]);
    const third = decideGoalsReached(second.snapshot, [progress(11)]);
    expect(third.reached).toEqual([]);
  });

  it('does not announce it again when the integration wobbles around the goal', () => {
    let snap: GoalSnapshot | null = decideGoalsReached(null, [progress(8)]).snapshot;
    snap = decideGoalsReached(snap, [progress(10)]).snapshot;
    snap = decideGoalsReached(snap, [progress(9.5)]).snapshot;
    expect(decideGoalsReached(snap, [progress(10)]).reached).toEqual([]);
  });

  it('arms again when the goal is raised, and says nothing about a goal set below what is already there', () => {
    let snap = decideGoalsReached(null, [progress(8)]).snapshot;
    snap = decideGoalsReached(snap, [progress(10)]).snapshot;
    snap = decideGoalsReached(snap, [progress(10, 15)]).snapshot;
    expect(decideGoalsReached(snap, [progress(15, 15)]).reached).toHaveLength(1);
    expect(decideGoalsReached(snap, [progress(15, 15), progress(20, 5, 'M31', null)]).reached.map(r => r.objectId)).toEqual(['NGC891']);
  });
});

describe('deciding which goals fit tonight', () => {
  const name = (id: string) => `name of ${id}`;
  it('lists the goals whose time left fits in the hours the object is up', () => {
    const goals = goalsWithinReach([progress(7), progress(2, 10, 'M31')], id => (id === 'NGC891' ? 4 : 5), new Set(), name);
    expect(goals).toEqual([{ objectId: 'NGC891', objectName: 'name of NGC891', filter: 'D1', goalSec: 10 * H, exposureSec: 7 * H, leftSec: 3 * H, clearHours: 4 }]);
  });
  it('leaves out goals already reached, already announced, or on objects not up or not in the catalog', () => {
    expect(goalsWithinReach([progress(10)], () => 8, new Set(), name)).toEqual([]);
    expect(goalsWithinReach([progress(7)], () => 8, new Set([`NGC891|D1|${10 * H}`]), name)).toEqual([]);
    expect(goalsWithinReach([progress(7)], () => 0, new Set(), name)).toEqual([]);
    expect(goalsWithinReach([progress(7)], () => null, new Set(), name)).toEqual([]);
  });
});

describe('hours up tonight', () => {
  it("reads the object's time above the site's floor inside the imaging window, from the catalog", () => {
    setActiveSite(createSite({ name: 'Chicago', latitude: 41.9, longitude: -87.6, timezone: 'America/Chicago' }).id);
    const site = getActiveSite();
    // Andromeda is up most of a late-November night from Chicago; 47 Tucanae never rises there.
    expect(hoursUpTonight('M31', site, '2026-11-27')).toBeGreaterThan(5);
    expect(hoursUpTonight('NGC104', site, '2026-11-27')).toBe(0);
    expect(hoursUpTonight('Not a catalog object', site, '2026-11-27')).toBeNull();
  });
});

describe('clear hours while the object is up', () => {
  const HOUR = 3600_000;
  /** A forecast for every hour from noon to noon in Chicago, cloudy except where `clear` says. */
  const forecast = (clear: (hourUtc: Date) => boolean, precip = 0) => Array.from({ length: 24 }, (_, i) => {
    const at = new Date(Date.parse('2026-11-27T18:00:00Z') + i * HOUR);
    return { time: at.toISOString(), cloudCover: clear(at) ? 5 : 95, precipProb: precip } as ForecastHour;
  });
  const hoursWith = (hours: ForecastHour[], from = new Date('2026-11-27T23:00:00Z')) => {
    setActiveSite(createSite({ name: 'Chicago clear', latitude: 41.9, longitude: -87.6, timezone: 'America/Chicago' }).id);
    return hoursUpTonight('M31', getActiveSite(), '2026-11-27', { hours, maxCloudCover: 30, from });
  };

  it('counts only forecast clear hours, under the cloud limit and dry', () => {
    const up = hoursUpTonight('M31', getActiveSite(), '2026-11-27')!;
    expect(hoursWith(forecast(() => false))).toBe(0);
    expect(hoursWith(forecast(() => true))).toBeCloseTo(up, 0);
    // Two clear hours in the middle of the night (02:00 to 04:00 UTC is 20:00 to 22:00 in Chicago).
    expect(hoursWith(forecast(at => at.getUTCHours() === 2 || at.getUTCHours() === 3))).toBe(2);
    expect(hoursWith(forecast(() => true, 80))).toBe(0);
  });

  it('counts nothing already gone by the time of the check, and nothing the forecast does not cover', () => {
    expect(hoursWith(forecast(() => true), new Date('2026-11-28T13:00:00Z'))).toBe(0);
    expect(hoursWith([])).toBe(0);
  });
});

describe('the goal checks', () => {
  let current: ObjectIntegrationProgress[] = [];
  let reads = 0;
  const sources: GoalAlertSources = {
    progress: () => { reads++; return current; },
    names: () => new Map([['NGC891', 'NGC 891']]),
    hoursUp: () => 5,
    forecast: () => Promise.resolve([]),
  };
  const channel = (events: AlertEventType[], name = 'ntfy') =>
    createAlertChannel({ name, kind: 'webhook', url: `${base}/${name}`, events });
  const sentTo = (event: string) => received.filter(r => r.body.event === event).map(r => r.url);
  /** 16:00 and 18:00 in Chicago on the 27th: before and after the 17:00 evening check. */
  const BEFORE = new Date('2026-11-27T22:00:00Z');
  const EVENING = new Date('2026-11-28T00:00:00Z');

  beforeEach(() => {
    received = []; current = []; reads = 0;
    _resetGoalAlertsForTests();
    for (const c of listAlertChannels()) deleteAlertChannel(c.id);
    setAlertState('goal.progress', null);
    setAlertState('goal.close.lastNight', null);
    setAlertState('goal.close.announced', null);
    setAlertConfig({ clearNight: { checkTime: '17:00' } });
    setActiveSite(createSite({ name: 'Backyard', latitude: 41.9, longitude: -87.6, timezone: 'America/Chicago' }).id);
  });

  it('is off by default: a new channel gets neither, and nothing is worked out', async () => {
    channel(['night.clear', 'import.finished', 'import.failed']);
    current = [progress(8)];
    expect(await runGoalAlerts(BEFORE, sources)).toBe(0);
    current = [progress(10)];
    expect(await runGoalAlerts(new Date(EVENING.getTime() + 3600_000), sources)).toBe(0);
    expect(reads).toBe(0);
    expect(received).toEqual([]);
  });

  it('sends a reached goal once, only to the destinations that asked for it', async () => {
    channel(['goal.reached'], 'yes');
    channel(['import.finished'], 'no');
    current = [progress(8)];
    expect(await runGoalAlerts(BEFORE, sources)).toBe(0);
    current = [progress(10.5)];
    // Within ten minutes of the last look the check does not run again.
    expect(await runGoalAlerts(new Date(BEFORE.getTime() + 60_000), sources)).toBe(0);
    expect(await runGoalAlerts(new Date(BEFORE.getTime() + 10 * 60_000), sources)).toBe(1);
    expect(sentTo('goal.reached')).toEqual(['/yes']);
    expect(received[0]!.body).toMatchObject({ title: 'NGC 891 reached its 10 h D1 goal', message: 'Every goal for NGC 891 is done.' });
    expect(await runGoalAlerts(new Date(BEFORE.getTime() + 20 * 60_000), sources)).toBe(0);
    expect(sentTo('goal.reached')).toHaveLength(1);
  });

  it('forgets what it compared while nobody listens, so turning it on again announces nothing old', async () => {
    const c = channel(['goal.reached']);
    current = [progress(8)];
    await runGoalAlerts(BEFORE, sources);
    deleteAlertChannel(c.id);
    current = [progress(10)];
    await runGoalAlerts(new Date(BEFORE.getTime() + 10 * 60_000), sources);
    channel(['goal.reached']);
    expect(await runGoalAlerts(new Date(BEFORE.getTime() + 20 * 60_000), sources)).toBe(0);
    expect(received).toEqual([]);
  });

  it('sends the goals within reach once, at the evening check', async () => {
    channel(['goal.close']);
    current = [progress(7)];
    expect(await runGoalAlerts(BEFORE, sources)).toBe(0);
    expect(await runGoalAlerts(EVENING, sources)).toBe(1);
    expect(received[0]!.body).toMatchObject({
      event: 'goal.close',
      title: 'Finish NGC 891 tonight?',
      message: '3 h of D1 left to shoot, and 5 h of clear sky while it is up.',
      data: { siteName: 'Backyard', night: '2026-11-27', goals: [{ objectId: 'NGC891', filter: 'D1', clearHours: 5 }] },
    });
    // Later the same evening, and the next evening with the goal still open: not again.
    expect(await runGoalAlerts(new Date(EVENING.getTime() + 3600_000), sources)).toBe(0);
    expect(await runGoalAlerts(new Date(EVENING.getTime() + 24 * 3600_000), sources)).toBe(0);
    expect(received).toHaveLength(1);
    // A raised goal is a new one.
    current = [progress(7, 11)];
    expect(await runGoalAlerts(new Date(EVENING.getTime() + 48 * 3600_000), sources)).toBe(1);
  });

  it('does not use up the goal on a night with no clear time, and sends it on the next clear one', async () => {
    channel(['goal.close']);
    current = [progress(7)];
    let clear = 0;
    const cloudy: GoalAlertSources = { ...sources, hoursUp: () => clear };
    expect(await runGoalAlerts(EVENING, cloudy)).toBe(0);
    clear = 4;
    expect(await runGoalAlerts(new Date(EVENING.getTime() + 24 * 3600_000), cloudy)).toBe(1);
  });

  it('waits for a forecast: with none, the evening is not counted as checked, and it asks again later', async () => {
    channel(['goal.close']);
    current = [progress(7)];
    let asks = 0;
    let available = false;
    const flaky: GoalAlertSources = { ...sources, forecast: () => { asks++; return Promise.resolve(available ? [] : null); } };
    expect(await runGoalAlerts(EVENING, flaky)).toBe(0);
    // Not asked again every minute.
    expect(await runGoalAlerts(new Date(EVENING.getTime() + 60_000), flaky)).toBe(0);
    expect(asks).toBe(1);
    available = true;
    expect(await runGoalAlerts(new Date(EVENING.getTime() + 16 * 60_000), flaky)).toBe(1);
    expect(asks).toBe(2);
  });

  it('says nothing when no goal fits', async () => {
    channel(['goal.close']);
    current = [progress(2)];
    expect(await runGoalAlerts(EVENING, sources)).toBe(0);
    expect(received).toEqual([]);
  });
});

describe('the goal alert text', () => {
  it('names the object, the goal and the filter in every language', () => {
    for (const lang of ['en', 'fr', 'de', 'es', 'nl', 'it', 'pl', 'pt'] as const) {
      const reached = formatAlert({
        type: 'goal.reached', occurredAt: '',
        data: { objectId: 'NGC891', objectName: 'NGC 891', filters: [{ filter: 'D1', goalSec: 10 * H, exposureSec: 10.2 * H }], complete: false },
      }, lang);
      expect(reached.title, lang).toContain('NGC 891');
      expect(reached.title, lang).toContain('10 h');
      expect(reached.title, lang).toContain('D1');
      const close = formatAlert({
        type: 'goal.close', occurredAt: '',
        data: {
          siteName: 'Backyard', night: '2026-11-27', timeZone: 'America/Chicago',
          goals: [{ objectId: 'NGC891', objectName: 'NGC 891', filter: 'D1', goalSec: 10 * H, exposureSec: 7.6 * H, leftSec: 2.4 * H, clearHours: 5.5 }],
        },
      }, lang);
      expect(close.title, lang).toContain('NGC 891');
      expect(close.body, lang).toContain(lang === 'en' ? '2.5 h' : '2,5 h');
      expect(close.body, lang).toContain('D1');
    }
  });

  it('does not print an empty filter name for the no-filter bucket, and counts goals past the first five', () => {
    const reached = formatAlert({
      type: 'goal.reached', occurredAt: '',
      data: { objectId: 'M31', objectName: 'M31', filters: [{ filter: null, goalSec: 4 * H, exposureSec: 4 * H }], complete: true },
    }, 'en');
    expect(reached).toMatchObject({ title: 'M31 reached its 4 h goal', body: 'Every goal for M31 is done.' });
    const goals = Array.from({ length: 7 }, (_, i) => ({ objectId: `M${i}`, objectName: `M${i}`, filter: null, goalSec: 2 * H, exposureSec: 0.2 * H, leftSec: 1.8 * H, clearHours: 6 }));
    const close = formatAlert({ type: 'goal.close', occurredAt: '', data: { siteName: 'B', night: '2026-11-27', timeZone: 'UTC', goals } }, 'en');
    expect(close.title).toBe('7 goals within reach tonight');
    expect(close.body.split('\n')).toEqual(['M0: 2 h left, 6 h clear tonight', 'M1: 2 h left, 6 h clear tonight', 'M2: 2 h left, 6 h clear tonight',
      'M3: 2 h left, 6 h clear tonight', 'M4: 2 h left, 6 h clear tonight', '+2 more']);
  });
});
