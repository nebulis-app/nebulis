import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-poornight-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import { _setRetryDelayForTests } from '../../server/lib/alerts/delivery';
import {
  isPoorNight, libraryPoorNightSources, nightQuality, runPoorNightCheck, usualQuality, _resetPoorNightForTests, type NightReport, type PoorNightSources,
} from '../../server/lib/alerts/poorNight';
import { formatAlert } from '../../server/lib/alerts/messages';
import {
  createAlertChannel, deleteAlertChannel, getAlertState, listAlertChannels, setAlertState, updateAlertChannel,
} from '../../server/lib/alerts/store';
import type { AlertEventType } from '../../server/lib/alerts/types';
import db from '../../server/lib/db';
import { FRAME_METRICS_VERSION } from '../../server/lib/frameAnalysis/measure';

let receiver: http.Server;
let base: string;
let received: { url: string; body: Record<string, unknown> }[] = [];
let replies: number[] = [];

beforeAll(async () => {
  _setRetryDelayForTests(5);
  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => {
      received.push({ url: req.url ?? '', body: JSON.parse(body || '{}') });
      res.statusCode = replies.shift() ?? 200;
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

/** A measured night: `kept` of `frames` kept, every frame scored `score`; `unmeasured` more frames not measured yet. */
function report(frames: number, kept: number, score: number, unmeasured = 0, graded = true): NightReport {
  return {
    graded,
    measured: frames,
    total: frames + unmeasured,
    frames: [
      ...Array.from({ length: frames }, (_, i) => ({ kept: i < kept, verdict: { score } })),
      ...Array.from({ length: unmeasured }, () => ({ kept: true, verdict: null })),
    ],
  };
}

describe("a night's quality", () => {
  it('is its kept share and median score over the measured frames', () => {
    expect(nightQuality(report(40, 30, 72, 5))).toEqual({ frames: 40, keptPercent: 75, score: 72 });
  });
  it('says nothing for an ungraded night or one with too few frames', () => {
    expect(nightQuality(report(40, 30, 72, 0, false))).toBeNull();
    expect(nightQuality(report(19, 19, 90))).toBeNull();
  });
  it('compares with the median of at least two other nights', () => {
    const q = (keptPercent: number, score: number) => ({ frames: 50, keptPercent, score });
    expect(usualQuality([q(90, 80)])).toBeNull();
    expect(usualQuality([q(90, 80), q(70, 60), q(85, 75)])).toEqual({ keptPercent: 85, score: 75, nights: 3 });
  });
  it('is poor when either figure falls the chosen number of points below the usual', () => {
    const usual = { keptPercent: 85, score: 75 };
    expect(isPoorNight({ frames: 50, keptPercent: 60, score: 74 }, usual, 25)).toBe(true);
    expect(isPoorNight({ frames: 50, keptPercent: 84, score: 50 }, usual, 25)).toBe(true);
    expect(isPoorNight({ frames: 50, keptPercent: 61, score: 51 }, usual, 25)).toBe(false);
    expect(isPoorNight({ frames: 50, keptPercent: 60, score: 74 }, usual, 40)).toBe(false);
  });
});

describe('the poor-night check', () => {
  const NOW = new Date('2026-11-28T09:00:00Z');
  /** NGC 891's nights: two good ones, and the 27th that has just been measured. */
  let nights: Record<string, NightReport> = {};
  let measured: { objectId: string; night: string; measuredAt: string }[] = [];
  const sources: PoorNightSources = {
    measuredSince: since => {
      const fresh = measured.filter(m => m.measuredAt > since);
      return { nights: fresh, through: fresh.at(-1)?.measuredAt ?? null };
    },
    latestMeasurement: () => '2026-11-28T08:00:00.000Z',
    report: (_objectId, night) => nights[night] ?? report(0, 0, 0),
    nights: () => Object.keys(nights).sort().reverse(),
    name: () => 'NGC 891',
  };
  const channel = (events: AlertEventType[], name: string, points?: number) =>
    createAlertChannel({ name, kind: 'webhook', url: `${base}/${name}`, events, details: points === undefined ? undefined : { poorNightPoints: points } });
  const sentTo = () => received.filter(r => r.body.event === 'night.poor').map(r => r.url).sort();
  /** Enabled, then the first check sets where it starts from. */
  async function start() {
    expect(await runPoorNightCheck(new Date(NOW.getTime() - 3600_000), sources)).toBe(0);
    measured = [{ objectId: 'NGC891', night: '2026-11-27', measuredAt: '2026-11-28T08:30:00.000Z' }];
  }

  beforeEach(() => {
    received = []; replies = [];
    _resetPoorNightForTests();
    for (const c of listAlertChannels()) deleteAlertChannel(c.id);
    setAlertState('night.poor.watermark', null);
    setAlertState('night.poor.pending', null);
    measured = [];
    nights = { '2026-11-20': report(100, 90, 80), '2026-11-22': report(100, 84, 76), '2026-11-27': report(60, 30, 70) };
  });

  it('is off by default', async () => {
    channel(['night.clear', 'import.finished', 'import.failed'], 'default');
    await start();
    expect(await runPoorNightCheck(NOW, sources)).toBe(0);
    expect(received).toEqual([]);
    expect(getAlertState('night.poor.watermark')).toBeNull();
  });

  it("sends a poor night once, to each destination whose margin it passes", async () => {
    channel(['night.poor'], 'default');
    channel(['night.poor'], 'strict', 40);
    channel(['import.finished'], 'other');
    await start();
    // 50% kept against a usual 87%: 37 points below, past the default 25 but not 40.
    expect(await runPoorNightCheck(NOW, sources)).toBe(1);
    expect(sentTo()).toEqual(['/default']);
    expect(received[0]!.body).toMatchObject({
      title: 'NGC 891 had a poor night',
      message: '50% of 60 frames kept on November 27, usually 87%.',
      data: { objectId: 'NGC891', night: '2026-11-27', keptPercent: 50, usualKeptPercent: 87, otherNights: 2 },
    });
    // Measured again (a forced re-measure): still not sent twice.
    measured = [{ objectId: 'NGC891', night: '2026-11-27', measuredAt: '2026-11-28T08:45:00.000Z' }];
    expect(await runPoorNightCheck(new Date(NOW.getTime() + 300_000), sources)).toBe(0);
    expect(sentTo()).toEqual(['/default']);
  });

  it('follows the margin chosen for the destination', async () => {
    const strict = channel(['night.poor'], 'strict', 40);
    await start();
    expect(await runPoorNightCheck(NOW, sources)).toBe(0);
    updateAlertChannel(strict.id, { details: { poorNightPoints: 15 } });
    measured = [{ objectId: 'NGC891', night: '2026-11-27', measuredAt: '2026-11-28T08:50:00.000Z' }];
    expect(await runPoorNightCheck(new Date(NOW.getTime() + 300_000), sources)).toBe(1);
  });

  it('waits for a night still being measured, then judges it', async () => {
    channel(['night.poor'], 'default');
    nights['2026-11-27'] = report(60, 30, 70, 40);
    await start();
    expect(await runPoorNightCheck(NOW, sources)).toBe(0);
    nights['2026-11-27'] = report(100, 50, 70);
    expect(await runPoorNightCheck(new Date(NOW.getTime() + 300_000), sources)).toBe(1);
  });

  it('does not judge a night without enough other nights to compare with', async () => {
    channel(['night.poor'], 'default');
    delete nights['2026-11-22'];
    await start();
    expect(await runPoorNightCheck(NOW, sources)).toBe(0);
    expect(getAlertState<Record<string, string>>('night.poor.pending')).toEqual({});
  });

  it('starts from the newest measurement when turned on, not from the whole history', async () => {
    channel(['night.poor'], 'default');
    measured = [{ objectId: 'NGC891', night: '2026-11-27', measuredAt: '2026-11-27T23:00:00.000Z' }];
    expect(await runPoorNightCheck(NOW, sources)).toBe(0);
    expect(await runPoorNightCheck(new Date(NOW.getTime() + 300_000), sources)).toBe(0);
    expect(received).toEqual([]);
  });

  it('tries a destination that failed again later, without repeating the others', async () => {
    channel(['night.poor'], 'a');
    await start();
    replies = [400];
    expect(await runPoorNightCheck(NOW, sources)).toBe(0);
    channel(['night.poor'], 'b');
    // B is told at once; A waits out its retry delay.
    expect(await runPoorNightCheck(new Date(NOW.getTime() + 60_000), sources)).toBe(1);
    expect(await runPoorNightCheck(new Date(NOW.getTime() + 20 * 60_000), sources)).toBe(1);
    expect(await runPoorNightCheck(new Date(NOW.getTime() + 40 * 60_000), sources)).toBe(0);
    expect(received.map(r => r.url)).toEqual(['/a', '/b', '/a']);
  });

  it("looks past measurements that do not count, and picks up a recent sub-frame's night", async () => {
    channel(['night.poor'], 'default');
    const measure = (name: string, at: string, { version = FRAME_METRICS_VERSION, importedAt = NOW.toISOString(), role = 'sub', file = true } = {}) => {
      const rel = `NGC891/${name}`;
      if (file) {
        db.prepare(`INSERT INTO libraryFiles (objectId, relPath, fileName, originalName, role, captureDate, captureTime, bytes, importedAt)
          VALUES ('NGC891', ?, ?, ?, ?, '2026-11-27', '220000', 1, ?)`).run(rel, name, name, role, importedAt);
      }
      db.prepare("INSERT INTO frameMetrics (relPath, size, mtimeMs, version, metricsJson, measuredAt) VALUES (?, 1, 0, ?, '{}', ?)").run(rel, version, at);
    };
    const seen: string[] = [];
    // The real look at the database; only the judging is fixed.
    const real: Partial<PoorNightSources> = { report: (id, night) => { seen.push(`${id}|${night}`); return report(0, 0, 0); } };
    const check = () => runPoorNightCheck(NOW, { ...libraryPoorNightSources, ...real });
    setAlertState('night.poor.watermark', '2026-11-28T08:00:00.000Z');

    measure('old-version.fit', '2026-11-28T08:01:00.000Z', { version: FRAME_METRICS_VERSION - 1 });
    measure('long-ago.fit', '2026-11-28T08:02:00.000Z', { importedAt: '2025-01-01T00:00:00.000Z' });
    measure('stack.fit', '2026-11-28T08:03:00.000Z', { role: 'stacked' });
    measure('gone.fit', '2026-11-28T08:04:00.000Z', { file: false });
    await check();
    expect(seen).toEqual([]);
    expect(getAlertState('night.poor.watermark')).toBe('2026-11-28T08:04:00.000Z');

    measure('fresh.fit', '2026-11-28T08:05:00.000Z');
    await check();
    expect(seen).toEqual(['NGC891|2026-11-27']);
    expect(getAlertState('night.poor.watermark')).toBe('2026-11-28T08:05:00.000Z');
  });

  it('forgets what a removed destination was sent', async () => {
    const c = channel(['night.poor'], 'default');
    await start();
    await runPoorNightCheck(NOW, sources);
    expect(getAlertState(`night.poor.sent.${c.id}`)).toEqual(['NGC891|2026-11-27']);
    deleteAlertChannel(c.id);
    expect(getAlertState(`night.poor.sent.${c.id}`)).toBeNull();
  });
});

describe('the poor-night text', () => {
  it('names the object, the night and both figures in every language', () => {
    for (const lang of ['en', 'fr', 'de', 'es', 'nl', 'it', 'pl', 'pt'] as const) {
      const m = formatAlert({
        type: 'night.poor', occurredAt: '',
        data: { objectId: 'NGC891', objectName: 'NGC 891', night: '2026-11-27', frames: 60, keptPercent: 50, score: 41, usualKeptPercent: 87, usualScore: 78, otherNights: 2 },
      }, lang);
      expect(m.title, lang).toContain('NGC 891');
      expect(m.body, lang).toContain('27');
      for (const n of ['50', '60', '87']) expect(m.body, lang).toContain(n);
    }
  });
});
