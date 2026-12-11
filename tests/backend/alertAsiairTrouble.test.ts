import { describe, it, expect, beforeAll, afterAll, beforeEach, vi } from 'vitest';
import http from 'http';
import type { AddressInfo } from 'net';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const _path = require('path') as typeof import('path');
  const _process = require('process') as typeof import('process');
  const _root = _path.join(_process.cwd(), '.test-tmp');
  _fs.mkdirSync(_root, { recursive: true });
  const dir = _fs.mkdtempSync(_path.join(_root, 'nebulis-asiairtrouble-test-'));
  process.env.DATA_DIR = dir;
  return dir;
});

import fs from 'fs';
import db from '../../server/lib/db';
import { _setRetryDelayForTests } from '../../server/lib/alerts/delivery';
import { formatAlert } from '../../server/lib/alerts/messages';
import {
  GUIDING_GRACE_MS, GUIDING_BACK_MS, LOSS_QUIET_MS, MAX_ALERTS_PER_NIGHT,
  judgeTrouble, newTracker, runAsiairTrouble, takingLights, _resetAsiairTroubleForTests, type WatchedAsiair,
} from '../../server/lib/alerts/asiairTrouble';
import { applyImagerGuideEvent, applyRigEvent, emptyGuider, emptyRig, type GuiderState, type RigState } from '../../server/lib/asiair/live';
import { createAlertChannel, deleteAlertChannel, listAlertChannels } from '../../server/lib/alerts/store';
import type { AsiairTroubleAlertData } from '../../server/lib/alerts/types';

const T0 = Date.parse('2026-12-02T21:00:00Z');
const MIN = 60_000;

/** A rig in the middle of a plan's light frame, as the imager port tells it. */
function imaging(at = T0): { guider: GuiderState; rig: RigState } {
  const rig = emptyRig();
  const guider = emptyGuider();
  applyRigEvent(rig, { Event: 'Sequence', state: 'frame_start', progress: { cur_target: { target_name: 'M 31' }, cur_seq: { frame_type: 'light' } } }, at - 30 * MIN);
  applyImagerGuideEvent(guider, { Event: 'RestartGuide', state: 'complete' }, at - 30 * MIN);
  applyRigEvent(rig, { Event: 'Exposure', state: 'start', exp_us: 120_000_000 }, at);
  return { guider, rig };
}

describe('judging an ASIAIR night', () => {
  const guiding = (f: ReturnType<typeof judgeTrouble>) => f.find(x => x.trouble === 'guiding')!;

  it('knows a light frame from a centering or autofocus one', () => {
    const { rig } = imaging();
    expect(takingLights(rig)).toBe(true);
    applyRigEvent(rig, { Event: 'Exposure', state: 'start', tag: 'AutoFocus', exp_us: 2_000_000 }, T0 + MIN);
    expect(takingLights(rig)).toBe(false);
  });

  it('calls guiding stopped during lights a problem after three minutes, and over after two guided ones', () => {
    const { guider, rig } = imaging();
    const tracker = newTracker('2026-12-02');
    expect(guiding(judgeTrouble(tracker, guider, rig, [], T0)).state).toBe('mixed');
    applyImagerGuideEvent(guider, { Event: 'LoopingFrames', state: 'fail', error: 'fail to operate' }, T0 + MIN);
    expect(guiding(judgeTrouble(tracker, guider, rig, [], T0 + MIN)).state).toBe('mixed');
    const late = guiding(judgeTrouble(tracker, guider, rig, [], T0 + MIN + GUIDING_GRACE_MS));
    expect(late).toMatchObject({ state: 'problem', data: { guiderState: 'Stopped', minutes: 3 } });

    applyImagerGuideEvent(guider, { Event: 'RestartGuide', state: 'complete' }, T0 + 5 * MIN);
    expect(guiding(judgeTrouble(tracker, guider, rig, [], T0 + 5 * MIN)).state).toBe('mixed');
    expect(guiding(judgeTrouble(tracker, guider, rig, [], T0 + 5 * MIN + GUIDING_BACK_MS)).state).toBe('clear');
  });

  it('leaves the guider alone while the rig slews, focuses or has just flipped', () => {
    const { guider, rig } = imaging();
    const tracker = newTracker('2026-12-02');
    applyRigEvent(rig, { Event: 'MeridianFlip', state: 'complete' }, T0);
    applyImagerGuideEvent(guider, { Event: 'RestartGuide', state: 'fail', error: 'aborted' }, T0);
    for (const t of [T0, T0 + 2 * MIN, T0 + 4 * MIN]) expect(guiding(judgeTrouble(tracker, guider, rig, [], t)).state).not.toBe('problem');
  });

  it('counts guide-star losses from the log only once lights were taken, and ends them after a quiet spell', () => {
    const { guider, rig } = imaging();
    const tracker = newTracker('2026-12-02');
    // The plan looking for a guide star before its first light: whoever started it is watching.
    const setup = [T0 - 20 * MIN, T0 - 19 * MIN, T0 - 18 * MIN, T0 - 17 * MIN];
    expect(guiding(judgeTrouble(tracker, guider, rig, setup, T0)).state).not.toBe('problem');
    const losses = [...setup, T0 + 2 * MIN, T0 + 3 * MIN, T0 + 4 * MIN];
    expect(guiding(judgeTrouble(tracker, guider, rig, losses, T0 + 4 * MIN))).toMatchObject({ state: 'problem', data: { guiderState: 'StarLost', losses: 3 } });
    expect(guiding(judgeTrouble(tracker, guider, rig, losses, T0 + 4 * MIN + LOSS_QUIET_MS)).state).toBe('clear');
  });

  it('takes a failed autofocus from the log when the live events missed it, once', () => {
    const { guider, rig } = imaging();
    const tracker = newTracker('2026-12-02');
    const autofocus = (logged: { at: number; ok: boolean }) =>
      judgeTrouble(tracker, guider, rig, [], T0 + 10 * MIN, logged).filter(f => f.trouble === 'autofocus').map(f => f.state);
    expect(autofocus({ at: T0 + MIN, ok: false })).toEqual(['problem']);
    expect(autofocus({ at: T0 + MIN, ok: false })).toEqual([]);
    expect(autofocus({ at: T0 + 5 * MIN, ok: true })).toEqual(['clear']);
    // A result heard live after the log's one is the newer word.
    applyRigEvent(rig, { Event: 'AutoFocus', state: 'fail' }, T0 + 8 * MIN);
    expect(autofocus({ at: T0 + 6 * MIN, ok: true })).toEqual(['problem']);
  });

  it('calls a failed autofocus a problem until the next one works, and compares star sizes with the same filter', () => {
    const { guider, rig } = imaging();
    const tracker = newTracker('2026-12-02');
    const af = (state: string, at: number, hfd?: number) => {
      applyRigEvent(rig, { Event: 'AutoFocus', state, ...(hfd ? { result: { last_point: [5200, hfd] } } : {}) }, at);
      return judgeTrouble(tracker, guider, rig, [], at).filter(f => f.trouble !== 'guiding');
    };
    applyRigEvent(rig, { Event: 'WheelMove', state: 'complete', position: 1 }, T0);
    expect(af('complete', T0, 2.6)).toEqual([expect.objectContaining({ trouble: 'autofocus', state: 'clear' })]);
    expect(af('fail', T0 + 60 * MIN).map(f => [f.trouble, f.state])).toEqual([['autofocus', 'problem']]);
    // Judged once: the same result is not judged again on the next tick.
    expect(judgeTrouble(tracker, guider, rig, [], T0 + 61 * MIN).filter(f => f.trouble !== 'guiding')).toEqual([]);
    expect(af('complete', T0 + 90 * MIN, 3.5).map(f => [f.trouble, f.state, f.data.hfd, f.data.firstHfd])).toEqual([
      ['autofocus', 'clear', null, null], ['focusDrift', 'problem', 3.5, 2.6],
    ]);
    expect(af('complete', T0 + 120 * MIN, 2.7).find(f => f.trouble === 'focusDrift')!.state).toBe('clear');
    // Another filter starts its own reference.
    applyRigEvent(rig, { Event: 'WheelMove', state: 'complete', position: 2 }, T0 + 130 * MIN);
    expect(af('complete', T0 + 140 * MIN, 4).some(f => f.trouble === 'focusDrift')).toBe(false);
  });
});

let receiver: http.Server;
let base: string;
let calls: { url: string; body: Record<string, unknown> }[] = [];

beforeAll(async () => {
  _setRetryDelayForTests(5);
  receiver = http.createServer((req, res) => {
    let body = '';
    req.on('data', c => { body += c; });
    req.on('end', () => { calls.push({ url: req.url ?? '', body: JSON.parse(body || '{}') }); res.end('{}'); });
  });
  await new Promise<void>(r => receiver.listen(0, '127.0.0.1', r));
  base = `http://127.0.0.1:${(receiver.address() as AddressInfo).port}`;
});

afterAll(async () => {
  await new Promise<void>(r => receiver.close(() => r()));
  fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true });
});

beforeEach(() => {
  calls = [];
  _resetAsiairTroubleForTests();
  for (const c of listAlertChannels()) deleteAlertChannel(c.id);
  db.prepare("DELETE FROM alertState WHERE key LIKE 'asiairTrouble.%'").run();
});

describe('sending', () => {
  const kinds = () => calls.map(c => (c.body.data as AsiairTroubleAlertData).kind);

  it('sends nothing without a subscriber, then a problem once, back to normal once, and caps a bad night', async () => {
    const { guider, rig } = imaging();
    let losses: number[] = [];
    const load = (): WatchedAsiair[] => [{ telescopeId: 'air', telescopeName: 'Elendil', live: { plan: { target: null } as never, guider, rig }, losses }];
    expect(await runAsiairTrouble(new Date(T0), load)).toBe(0);

    createAlertChannel({ name: 'other', kind: 'webhook', url: `${base}/other`, events: ['night.watchdog'] });
    createAlertChannel({ name: 'hook', kind: 'webhook', url: `${base}/hook`, events: ['asiair.trouble'] });
    await runAsiairTrouble(new Date(T0), load);
    let t = T0;
    for (let round = 0; round < MAX_ALERTS_PER_NIGHT + 1; round++) {
      losses = [...losses, t + MIN, t + 2 * MIN, t + 3 * MIN];
      expect(await runAsiairTrouble(new Date(t + 3 * MIN), load)).toBe(round < MAX_ALERTS_PER_NIGHT ? 1 : 0);
      expect(await runAsiairTrouble(new Date(t + 4 * MIN), load)).toBe(0);
      // Quiet and guided for a while: over.
      await runAsiairTrouble(new Date(t + 3 * MIN + LOSS_QUIET_MS - MIN), load);
      expect(await runAsiairTrouble(new Date(t + 3 * MIN + LOSS_QUIET_MS), load)).toBe(round < MAX_ALERTS_PER_NIGHT ? 1 : 0);
      t += LOSS_QUIET_MS + 10 * MIN;
    }
    expect(kinds()).toEqual(['problem', 'recovered', 'problem', 'recovered', 'problem', 'recovered']);
    expect(calls.every(c => c.url === '/hook')).toBe(true);
    expect(calls[0].body).toMatchObject({ event: 'asiair.trouble', data: { trouble: 'guiding', telescopeName: 'Elendil', target: 'M 31', losses: 3 } });
  });
});

describe('the message', () => {
  const data: AsiairTroubleAlertData = {
    kind: 'problem', trouble: 'guiding', telescopeId: 'air', telescopeName: 'Elendil', night: '2026-12-02', target: 'M 31',
    guiderState: 'Stopped', minutes: 4, losses: null, hfd: null, firstHfd: null,
  };
  const event = (d: AsiairTroubleAlertData) => ({ type: 'asiair.trouble' as const, occurredAt: '2026-12-02T22:00:00Z', data: d });

  it('says what went wrong, for how long, and what to check', () => {
    const en = formatAlert(event(data), 'en');
    expect(en.title).toBe('Elendil: guiding lost');
    expect(en.body.split('\n')).toEqual([
      'Not guiding for 4 min while taking light frames (Stopped).',
      'Clouds, the guide star, or the mount?',
      'Target: M 31',
    ]);
    const drift = formatAlert(event({ ...data, trouble: 'focusDrift', guiderState: null, minutes: null, hfd: 3.5, firstHfd: 2.6 }), 'fr');
    expect(drift.title).toBe('Elendil : mise au point qui dérive');
    expect(drift.body).toContain('3.50 contre 2.60');
    expect(formatAlert(event({ ...data, kind: 'recovered' }), 'en')).toMatchObject({ title: 'Elendil: back to normal', body: 'Guiding again.\nTarget: M 31' });
  });
});
