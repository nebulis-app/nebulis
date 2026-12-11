import { describe, it, expect } from 'vitest';
import {
  applyGuiderEvent, applyImagerEvent, applyImagerGuideEvent, applyRigEvent, currentAppState, emptyGuider, emptyImager, emptyRig,
  planIsCurrent, planState, recentGuiding, type PlanRow,
} from '../../server/lib/asiair/live';

describe('imager events', () => {
  it('reads the events a real ASIAIR pushes (firmware 45.21)', () => {
    const s = emptyImager();
    const lines = [
      '{"Event":"Version","Timestamp":"24673.46","name":"ASI AIR imager","svr_ver_string":"1.0","svr_ver_int":29,"firmware_ver_int":4521}',
      '{"Event":"Temperature","Timestamp":"25198.09","value":-10.000000}',
      '{"Event":"CoolerPower","Timestamp":"25198.09","value":43}',
      '{"Event":"Station","Timestamp":"24676.39","sig_lev":-46}',
      '{"Event":"PiStatus","Timestamp":"24686.61","is_overtemp":false,"temp":43.500000,"is_undervolt":true,"is_over_current":false}',
      '{"Event":"CAAMove","Timestamp":"25322.23","state":"working","lapse_ms":0,"current_angle":359.600006,"route":[]}',
      '{"Event":"SolveAngleUpdate","Timestamp":"25322.47","update_timestamp":1796188459,"current_angle":270.0}',
      '{"Event":"SomethingNew","value":1}',
    ];
    for (const l of lines) applyImagerEvent(s, JSON.parse(l), 1000);
    expect(s).toMatchObject({
      firmware: 4521, temperatureC: -10, coolerPowerPct: 43, signalDbm: -46, piTempC: 43.5, piWarning: 'undervolt', updatedAt: 1000,
    });
    expect(s.rotatorDeg).toBeCloseTo(359.6, 3);
  });
});

describe('guider events (PHD2 protocol)', () => {
  it('follows guiding, a lost star, settling and a stop', () => {
    const s = emptyGuider();
    applyGuiderEvent(s, { Event: 'AppState', State: 'Stopped' }, 0);
    expect(s.appState).toBe('Stopped');
    applyGuiderEvent(s, { Event: 'SettleBegin' }, 1);
    expect(s.settling).toBe(true);
    applyGuiderEvent(s, { Event: 'GuideStep', RADistanceRaw: 0.4, DECDistanceRaw: -0.2 }, 2);
    applyGuiderEvent(s, { Event: 'SettleDone', Status: 1, Error: 'timed-out waiting for guider to settle' }, 3);
    applyGuiderEvent(s, { Event: 'StarLost', Status: 'Star lost - low SNR' }, 4);
    expect(s).toMatchObject({ appState: 'Guiding', settling: false, lastStarLostAt: 4, lastSettle: { at: 3, ok: false, error: 'timed-out waiting for guider to settle' } });
    expect(s.steps).toEqual([{ at: 2, ra: 0.4, dec: -0.2, starLost: false }, { at: 4, ra: null, dec: null, starLost: true }]);
    applyGuiderEvent(s, { Event: 'GuidingStopped' }, 5);
    expect(s.appState).toBe('Stopped');
  });

  it('gives the RMS of the last minutes in arc-seconds with the pixel scale', () => {
    const now = 3_600_000;
    const steps = [
      ...Array.from({ length: 10 }, (_, i) => ({ at: now - 60_000 + i, ra: i % 2 ? 1 : -1, dec: i % 2 ? 0.5 : -0.5, starLost: false })),
      { at: now - 30_000, ra: null, dec: null, starLost: true },
      // Older than the window: left out.
      { at: now - 20 * 60_000, ra: 50, dec: 50, starLost: false },
    ];
    const r = recentGuiding(steps, now, 2);
    expect(r.rmsRa).toBeCloseTo(2, 6);
    expect(r.rmsDec).toBeCloseTo(1, 6);
    expect(r).toMatchObject({ steps: 11, starLost: 1 });
    expect(recentGuiding(steps.slice(0, 3), now, 2).rmsTotal).toBeNull();
  });
});

describe('planIsCurrent', () => {
  it('is last night in the morning after, and not a night from days ago', () => {
    const now = Date.parse('2026-12-03T14:00:00Z');
    expect(planIsCurrent('2026-12-03T11:00:00Z', now)).toBe(true);
    expect(planIsCurrent('2026-12-01T11:00:00Z', now)).toBe(false);
  });
});

describe('planState', () => {
  const row = (at: string, type: PlanRow['type'], data: Record<string, unknown> = {}, target: string | null = 'NGC 869'): PlanRow =>
    ({ at, type, target, message: '', data });

  it('says where the plan is: target, batch progress, tonight, last autofocus and flips', () => {
    const p = planState('2026-12-01', [
      row('2026-12-01T17:45:18Z', 'target', { name: 'NGC 869' }),
      row('2026-12-01T17:52:22Z', 'shooting', { count: 300, exposureSec: 60, frameType: 'light' }),
      row('2026-12-01T18:02:13Z', 'autofocus', { position: 5282, temperatureC: 1.1 }),
      row('2026-12-01T18:03:45Z', 'light', { exposureSec: 60, index: 1 }),
      row('2026-12-01T18:04:46Z', 'light', { exposureSec: 60, index: 2 }),
      row('2026-12-01T18:05:00Z', 'center'),
      row('2026-12-01T20:15:50Z', 'rotate_failed', { reason: 'obstacle encountered' }),
      row('2026-12-01T23:00:00Z', 'flip'),
    ]);
    expect(p).toMatchObject({
      night: '2026-12-01', target: 'NGC 869', running: true,
      batch: { count: 300, exposureSec: 60, frameType: 'light', done: 2 },
      lights: 2, integrationSec: 120, lastFrameAt: '2026-12-01T18:04:46Z',
      lastAutofocus: { at: '2026-12-01T18:02:13Z', position: 5282, temperatureC: 1.1 },
      flips: 1, problems: 1, lastLineAt: '2026-12-01T23:00:00Z',
    });
    // Newest first, without single frames or centering steps.
    expect(p.recent.map(r => r.type)).toEqual(['flip', 'rotate_failed', 'autofocus', 'shooting', 'target']);
  });

  it('says where the mount, the filter wheel and the rotator are', () => {
    const p = planState('2026-12-01', [
      row('t1', 'slew', { raHours: 2.36, decDeg: 57.2 }),
      row('t2', 'solve', { raHours: 2.3625, decDeg: 57.21, angleDeg: 175.5, stars: 1700 }),
      row('t3', 'rotate', { fromDeg: 175.5, toDeg: 16 }),
      row('t4', 'tracking', { on: true }),
      row('t5', 'filter', { from: 'H', to: 'None' }),
    ]);
    expect(p.mount).toEqual({ raHours: 2.3625, decDeg: 57.21, solved: true, at: 't2', tracking: true, home: false });
    expect(p.filter).toBe('None');
    expect(p.rotatorDeg).toBe(16);
    expect(p.recent.map(r => r.type)).toEqual(['filter', 'rotate']);
    expect(planState('n', [row('t1', 'tracking', { on: true }), row('t2', 'home')]).mount).toMatchObject({ home: true, tracking: false });
  });

  it('is not running once the run has ended, and empty with no night', () => {
    expect(planState('2026-12-01', [row('a', 'target'), row('b', 'run_end', { how: 'finished' })]).running).toBe(false);
    expect(planState(null, [])).toMatchObject({ night: null, target: null, running: false, batch: null, recent: [] });
  });
});

// Events as a real ASIAIR pushed them during a mosaic plan (firmware 45.21, night of 2026-12-02), trimmed to the fields read.
const PROGRESS = (lapse: number, name = 'M 31_1-1', planEnd = false) => ({
  progress: {
    targets: { total: 4, lapse: 0 }, cur_plan: { total: 300, lapse }, cur_target: { total: 75, lapse, target_name: name, id: 1 },
    cur_seq: { total: 75, lapse, frame_type: 'light', id: 1 }, plan_end: planEnd,
  },
  target: { current_name: name, current_index: 1, total: 4, plan_end: planEnd },
  frame_summary: { current_index: lapse + 1, complete_num: lapse, total: 300 },
});

describe('the rig during a plan (imager and mount events)', () => {
  it('follows the plan, the exposure, the saved file and the flip', () => {
    const r = emptyRig();
    applyRigEvent(r, { Event: 'Sequence', state: 'start' }, 1);
    applyRigEvent(r, { Event: 'AutoGoto', page: 'plan', tag: 'Exposure', func: 'goto_ra_dec', state: 'start', target_ra_dec: [0.732133, 40.865295], target_angle: 236.567352, target_name: 'M 31_1-1' }, 2);
    applyRigEvent(r, { Event: 'AutoGoto', state: 'complete', lapse_ms: 55911, count: 3, route: [] }, 3);
    applyRigEvent(r, { Event: 'Sequence', state: 'frame_complete', ...PROGRESS(2) }, 4);
    applyRigEvent(r, { Event: 'Exposure', page: 'plan', state: 'start', exp_us: 120000000, gain: 100 }, 5);
    applyRigEvent(r, { Event: 'SaveImage', state: 'complete', filename: 'Light_M 31_1-1_120.0s_Bin1_None_gain100_20261202-202213_237.1deg_-7.9C_0002.fit' }, 6);
    expect(r).toMatchObject({
      sequence: { state: 'running' },
      progress: { target: 'M 31_1-1', targetIndex: 1, targets: 4, frameType: 'light', done: 2, total: 75, planDone: 2, planTotal: 300 },
      exposure: { page: 'plan', tag: 'Exposure', seconds: 120, startedAt: 5, state: 'running' },
      lastFile: { at: 6 },
      goto: { kind: 'center', state: 'complete', attempts: 3 },
    });
    expect(r.rotatorTargetDeg).toBeCloseTo(236.57, 2);

    applyRigEvent(r, { Event: 'AutoGoto', page: 'plan', tag: 'Exposure-MeridianFlip', func: 'merid_flip', state: 'start', target_angle: 236.567352 }, 7);
    expect(r.goto).toMatchObject({ kind: 'flip', state: 'running' });
    // The flip's slew ended the light under way, though its `complete` never came.
    expect(r.exposure?.state).toBe('failed');
    applyRigEvent(r, { Event: 'MeridianFlip', state: 'complete' }, 8);
    expect(r).toMatchObject({ lastFlipAt: 8, goto: { kind: 'flip', state: 'complete' } });
  });

  it('counts failed solves in a row and says why centering gave up', () => {
    const r = emptyRig();
    applyRigEvent(r, { Event: 'PlateSolve', state: 'complete', result: { star_number: 2500, duration_ms: 6183 } }, 1);
    for (let i = 0; i < 3; i++) applyRigEvent(r, { Event: 'PlateSolve', state: 'fail', error: 'solve failed', code: 251, result: { star_number: 700 } }, 2 + i);
    expect(r.solve).toEqual({ at: 4, ok: false, stars: 700, error: 'solve failed', failsInRow: 3 });
    applyRigEvent(r, { Event: 'PlateSolve', state: 'fail', error: 'aborted', code: 253 }, 4.5);
    expect(r.solve?.failsInRow).toBe(3);
    applyRigEvent(r, { Event: 'AutoGoto', page: 'plan', tag: 'Exposure', func: 'goto_ra_dec', state: 'start' }, 5);
    applyRigEvent(r, { Event: 'AutoGoto', page: 'plan', tag: 'Exposure', func: 'goto_ra_dec', state: 'fail', error: 'target time out', code: 513 }, 6);
    expect(r.goto).toMatchObject({ kind: 'center', state: 'failed', error: 'target time out' });
    applyRigEvent(r, { Event: 'Sequence', state: 'fail', error: 'aborted', code: 253 }, 7);
    expect(r.sequence).toEqual({ state: 'failed', error: 'aborted', at: 7 });
  });

  it('reads the autofocus, the focuser, the wheel and the mount from both ports', () => {
    const r = emptyRig();
    applyRigEvent(r, { Event: 'AutoFocus', state: 'start', comment: 'manually', code: 0 }, 1);
    expect(r.autofocus).toMatchObject({ state: 'running', at: 1 });
    applyRigEvent(r, { Event: 'FocuserMove', state: 'working', target: 5405, current: 5255 }, 2);
    expect(r.focuserPosition).toBe(5255);
    applyRigEvent(r, { Event: 'AutoFocus', state: 'complete', result: { last_point: [5261, 2.5] } }, 3);
    expect(r.autofocus).toEqual({ state: 'complete', position: 5261, hfd: 2.5, at: 3 });
    expect(r.focuserPosition).toBe(5261);
    applyRigEvent(r, { Event: 'WheelMove', state: 'complete', position: 1 }, 4);
    expect(r.filterSlot).toBe(1);

    // 4400 speaks RA and Dec, 4700 cur_ra_dec.
    applyRigEvent(r, { Event: 'ScopeGoto', state: 'working', RA: 2.031944, Dec: 90.0, route: [] }, 5);
    expect(r.mount).toMatchObject({ raHours: 2.031944, decDeg: 90, slewing: true });
    // A missed complete: the next exposure says the slew is over.
    applyRigEvent(r, { Event: 'Exposure', page: 'plan', tag: 'Exposure-AutoGoto', state: 'start', exp_us: 2000000 }, 5.5);
    expect(r.mount?.slewing).toBe(false);
    applyRigEvent(r, { Event: 'ScopeGoto', state: 'complete', cur_ra_dec: [0.731944, 40.865555], route: ['AutoGoto'] }, 6);
    applyRigEvent(r, { Event: 'ScopeTrack', state: 'on' }, 7);
    expect(r.mount).toEqual({ raHours: 0.731944, decDeg: 40.865555, tracking: true, slewing: false, home: false, at: 7 });
    applyRigEvent(r, { Event: 'ScopeHome', state: 'complete', RA: 18.113333, Dec: 90.0, route: [] }, 8);
    expect(r.mount).toMatchObject({ home: true, tracking: false, slewing: false });
  });

  it('marks the plan ended when the ASIAIR says so', () => {
    const r = emptyRig();
    applyRigEvent(r, { Event: 'Target', state: 'complete', ...PROGRESS(75, 'M 31_2-2', true) }, 1);
    expect(r.sequence).toMatchObject({ state: 'ended' });
  });
});

describe('guiding heard on the imager port', () => {
  it('follows restarts and settles when the guider port says nothing', () => {
    const g = emptyGuider();
    applyImagerGuideEvent(g, { Event: 'RestartGuide', state: 'start' }, 1);
    expect(g.appState).toBe('Starting');
    applyImagerGuideEvent(g, { Event: 'RestartGuide', state: 'complete' }, 2);
    applyImagerGuideEvent(g, { Event: 'Settle', state: 'guide_settling' }, 3);
    expect(g).toMatchObject({ appState: 'Guiding', settling: true });
    applyImagerGuideEvent(g, { Event: 'Settle', state: 'fail', error: 'settle timeout', code: 239 }, 4);
    expect(g).toMatchObject({ settling: false, lastSettle: { at: 4, ok: false, error: 'settle timeout' } });
    applyImagerGuideEvent(g, { Event: 'Settle', state: 'complete' }, 5);
    expect(g.lastSettle).toEqual({ at: 5, ok: true, error: null });
    applyImagerGuideEvent(g, { Event: 'RestartGuide', state: 'fail', error: 'aborted', code: 253 }, 6);
    expect(g).toMatchObject({ appState: 'Stopped', lastSettle: { ok: false, error: 'aborted' } });
  });

  it('forgets a passing state nothing has confirmed for two minutes, not a lasting one', () => {
    const g = emptyGuider();
    applyGuiderEvent(g, { Event: 'LoopingExposures', Frame: 1 }, 0);
    expect(currentAppState(g, 60_000)).toBe('Looping');
    expect(currentAppState(g, 3 * 60_000)).toBeNull();
    applyImagerGuideEvent(g, { Event: 'Settle', state: 'complete' }, 0);
    expect(currentAppState(g, 3 * 60 * 60_000)).toBe('Guiding');
  });

  it('keeps the ASIAIR\'s alerts', () => {
    const s = emptyImager();
    applyImagerEvent(s, { Event: 'Alert', Msg: 'Exceed the maximum number of connections', Type: 'error', code: 429 }, 9);
    expect(s.lastAlert).toEqual({ at: 9, message: 'Exceed the maximum number of connections' });
  });
});
