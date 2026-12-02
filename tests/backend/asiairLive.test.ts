import { describe, it, expect } from 'vitest';
import {
  applyGuiderEvent, applyImagerEvent, emptyGuider, emptyImager, planState, recentGuiding, type PlanRow,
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
