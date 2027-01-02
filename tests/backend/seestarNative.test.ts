import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { precessFromJ2000, precessToJ2000 } from '../../server/lib/precession.js';
import { ScopeLink, ScopeLinkError } from '../../server/lib/seestar/scopeLink.js';
import { runOperation } from '../../server/lib/seestar/native/operation.js';
import {
  autofocus, changeSettings, foldArm, gotoCoordinates, moveFocuser, nudge, openArm, readFocuser, readPosition, sendPlan, setDither,
  setFilterWheel, setGain, setObserverLocation, setStackExposure, setTracking, startStacking, startView, stopPlan, stopView, syncCoordinates,
} from '../../server/lib/seestar/native/commands.js';
import { buildFirmwarePlan, isSamePlan } from '../../server/lib/seestar/native/planHandoff.js';
import { fakeScope, newRsaKey, type FakeScope, type Frame, type Reply } from './helpers/scopeFixtures.js';

const KEY = newRsaKey();

// The scope speaks coordinates of the date, so the clock is fixed and every position is checked against the same conversion.
const NOW = new Date('2026-11-05T02:00:00Z');
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'], now: NOW }); });
afterEach(() => { vi.useRealTimers(); });
/** What the scope should be sent for a J2000 position. */
const sky = (ra: number, dec: number): [number, number] => { const p = precessFromJ2000({ ra, dec }, NOW); return [p.ra, p.dec]; };
let scope: FakeScope | null = null;
let link: ScopeLink | null = null;

async function connect(handler: (frame: Frame, scope: FakeScope) => Reply): Promise<{ scope: FakeScope; link: ScopeLink }> {
  scope = await fakeScope(handler, { verifyWith: KEY });
  link = new ScopeLink('127.0.0.1', { port: scope.port, key: () => KEY, requestTimeoutMs: 2000, keepaliveMs: 100 });
  return { scope, link };
}

afterEach(async () => {
  await scope?.close();
  scope = null;
  link = null;
});

/** What the scope was asked, minus the sign-in and the pings. */
const asked = (s: FakeScope): Array<{ method: string; params: unknown }> =>
  s.received.filter(f => !['get_verify_str', 'verify_client', 'pi_is_verified', 'test_connection'].includes(f.method)).map(f => ({ method: f.method, params: f.params }));

/** Answers "accepted", then says how the job ended after a moment. */
const job = (method: string, event: string, final: Record<string, unknown>) => (frame: Frame, s: FakeScope): Reply => {
  if (frame.method !== method) return { result: 0 };
  setTimeout(() => s.push({ Event: event, state: 'working' }), 5);
  setTimeout(() => s.push({ Event: event, ...final }), 20);
  return { result: 0 };
};

describe('native jobs wait for the scope to say how they ended', () => {
  it('a go to is done when ScopeGoto completes, and sends the coordinates as hours and degrees', async () => {
    const { scope: s, link: l } = await connect(job('scope_goto', 'ScopeGoto', { state: 'complete' }));
    const result = await gotoCoordinates(l, 5.588, -5.39);
    expect(result.state).toBe('complete');
    expect(asked(s)).toEqual([{ method: 'scope_goto', params: sky(5.588, -5.39) }]);
    // About 0.3 degrees of precession: sending J2000 as it is would land a quarter of the field off.
    expect(Math.abs(sky(5.588, -5.39)[0] - 5.588)).toBeGreaterThan(0.02);
  });

  it('reports a failure with the scope\'s message and code', async () => {
    const { link: l } = await connect(job('start_auto_focuse', 'AutoFocus', { state: 'fail', error: 'no star is detected', code: 279 }));
    const result = await autofocus(l);
    expect(result).toMatchObject({ state: 'fail', error: 'no star is detected', code: 279 });
  });

  it('reports a cancel', async () => {
    const { link: l } = await connect(job('scope_move_to_horizon', 'ScopeMoveToHorizon', { state: 'cancel' }));
    expect((await openArm(l)).state).toBe('cancel');
  });

  it('gives up with a timeout when no final event comes, and does not wait on other jobs\' events', async () => {
    const { scope: s, link: l } = await connect((frame, sc) => {
      if (frame.method === 'scope_park') setTimeout(() => sc.push({ Event: 'ScopeGoto', state: 'complete' }), 5);
      return { result: 0 };
    });
    const result = await runOperation(l, { start: () => l.request('scope_park', { equ_mode: true }), terminal: 'ScopeHome', timeoutMs: 150 });
    expect(result.state).toBe('timeout');
    expect(asked(s)).toEqual([{ method: 'scope_park', params: { equ_mode: true } }]);
  });

  it('stops a job it gave up on, so a timed-out go to does not leave the telescope moving', async () => {
    const { scope: s, link: l } = await connect(frame => (frame.method === 'scope_goto' ? { result: 0 } : { result: 0 }));
    const result = await runOperation(l, {
      start: () => l.request('scope_goto', [5.588, -5.39]),
      terminal: 'ScopeGoto',
      timeoutMs: 50,
      cleanup: () => stopView(l, 'ScopeGoto'),
    });
    expect(result.state).toBe('timeout');
    expect(asked(s).map(a => a.method)).toEqual(['scope_goto', 'iscope_stop_view']);
    expect(asked(s)[1].params).toEqual({ stage: 'ScopeGoto' });
  });

  it('ignores a "working" event and keeps waiting for the final one', async () => {
    const { link: l } = await connect(job('scope_park', 'ScopeHome', { state: 'complete' }));
    expect((await foldArm(l, false)).state).toBe('complete');
  });

  it('says the connection dropped when it does mid-job', async () => {
    const { scope: s, link: l } = await connect(frame => (frame.method === 'scope_goto' ? { result: 0 } : { result: 0 }));
    // Drop the connection once the scope has accepted the job, not after a fixed delay: under load the handshake can
    // take longer than that, and then the connection drops before the job starts instead of mid-job.
    let accepted!: () => void;
    const jobAccepted = new Promise<void>(resolve => { accepted = resolve; });
    const request = l.request.bind(l);
    vi.spyOn(l, 'request').mockImplementation(async (method, params, options) => {
      const reply = await request(method, params, options);
      if (method === 'scope_goto') accepted();
      return reply;
    });
    const pending = gotoCoordinates(l, 1, 1);
    await jobAccepted;
    s.dropAll();
    expect((await pending).state).toBe('closed');
  });

  it('throws at once when the scope refuses to start the job', async () => {
    const { link: l } = await connect(frame => (frame.method === 'scope_goto' ? { code: 207, error: 'fail to operate' } : { result: 0 }));
    await expect(gotoCoordinates(l, 1, 1)).rejects.toBeInstanceOf(ScopeLinkError);
  });

  it('start view sends the target and ends on AutoGoto', async () => {
    const { scope: s, link: l } = await connect(job('iscope_start_view', 'AutoGoto', { state: 'complete' }));
    const progress: string[] = [];
    const result = await startView(l, { raHours: 5.588, decDegrees: -5.39, targetName: 'M42', lightPollutionFilter: true }, e => progress.push(`${e.Event}:${String(e.state)}`));
    expect(result.state).toBe('complete');
    expect(progress).toContain('AutoGoto:working');
    expect(asked(s)).toEqual([{ method: 'iscope_start_view', params: { mode: 'star', target_ra_dec: sky(5.588, -5.39), target_name: 'M42', lp_filter: true } }]);
  });
});

describe('native requests send the shapes in the contract', () => {
  it('sends each plain command as written', async () => {
    const { scope: s, link: l } = await connect(() => ({ result: 0 }));
    await syncCoordinates(l, 1.5, 20);
    await setTracking(l, true);
    await startStacking(l, true);
    await stopView(l);
    await stopView(l, 'AutoFocus');
    await setFilterWheel(l, 2);
    await setGain(l, 120.4);
    await setStackExposure(l, 20);
    await setDither(l, { enable: true, pixels: 50, everyFrames: 5 });
    await changeSettings(l, { heater_enable: true });
    await setObserverLocation(l, 41.6, -93.6);
    await stopPlan(l);
    expect(asked(s)).toEqual([
      { method: 'scope_sync', params: sky(1.5, 20) },
      { method: 'scope_set_track_state', params: true },
      { method: 'iscope_start_stack', params: { restart: true } },
      { method: 'iscope_stop_view', params: { stage: null } },
      { method: 'iscope_stop_view', params: { stage: 'AutoFocus' } },
      { method: 'set_wheel_position', params: [2] },
      { method: 'set_control_value', params: ['gain', 120] },
      { method: 'set_setting', params: { exp_ms: { stack_l: 20000 } } },
      { method: 'set_setting', params: { stack_dither: { enable: true, pix: 50, interval: 5 } } },
      { method: 'set_setting', params: { heater_enable: true } },
      { method: 'set_user_location', params: { lat: 41.6, lon: -93.6, force: true } },
      { method: 'stop_func', params: { name: 'ViewPlan' } },
    ]);
  });

  it('keeps the focuser and the nudge inside the limits the scope enforces', async () => {
    const { scope: s, link: l } = await connect(() => ({ result: 0 }));
    await moveFocuser(l, -50);
    await moveFocuser(l, 996);
    await moveFocuser(l, 9000);
    await nudge(l, -90, 5000, 99);
    expect(asked(s)).toEqual([
      { method: 'move_focuser', params: { step: 0, ret_step: true } },
      { method: 'move_focuser', params: { step: 996, ret_step: true } },
      { method: 'move_focuser', params: { step: 2600, ret_step: true } },
      { method: 'scope_speed_move', params: { speed: 1500, angle: 270, dur_sec: 10 } },
    ]);
  });

  it('reads the position and the focuser', async () => {
    const { link: l } = await connect(frame => (frame.method === 'scope_get_equ_coord' ? { result: { ra: 5.5, dec: -5.4 } } : frame.method === 'get_focuser_position' ? { result: 1605 } : { result: 0 }));
    // The scope reports positions of the date; the caller gets J2000, and sending that back round-trips.
    const back = await readPosition(l);
    const expected = precessToJ2000({ ra: 5.5, dec: -5.4 }, NOW);
    expect(back).toEqual({ raHours: expected.ra, decDegrees: expected.dec });
    expect(sky(back.raHours as number, back.decDegrees as number)[0]).toBeCloseTo(5.5, 6);
    expect(await readFocuser(l)).toBe(1605);
  });

  it('builds the firmware plan with minutes after midnight and J2000 coordinates', async () => {
    const { scope: s, link: l } = await connect(() => ({ result: 0 }));
    await sendPlan(l, 'Tonight', '2026.10.31', [{ targetId: 123456789, name: 'M42', raHours: 5.588, decDegrees: -5.39, lightPollutionFilter: false, startMinute: 1410, durationMinutes: 240 }]);
    expect(asked(s)).toEqual([{
      method: 'set_view_plan',
      params: {
        plan_name: 'Tonight',
        update_time_seestar: '2026.10.31',
        plan_target_af: false,
        viewplan_gohome: false,
        list: [{ target_id: 123456789, target_name: 'M42', alias_name: 'M42', target_ra_dec: [5.588, -5.39], lp_filter: false, camera_mode: 'tele', start_min: 1410, duration_min: 240 }],
      },
    }]);
  });
});

describe('native mosaic', () => {
  it('sends the firmware mosaic block when a target has one', async () => {
    const { link } = await connect(() => ({ result: 0 }));
    await sendPlan(link, 'Nebulis mosaic', '2026.11.06', [{
      targetId: 1, name: 'M45', raHours: 3.79, decDegrees: 24.1, lightPollutionFilter: false,
      startMinute: 1380, durationMinutes: 30, mosaic: { scale: 2, angle: 12, starMapAngle: 0 },
    }], { autofocusEachTarget: false, goHomeWhenDone: false });
    const frame = asked(scope!).find(f => f.method === 'set_view_plan');
    expect(frame?.params).toMatchObject({ list: [{ mosaic: { scale: 2, angle: 12, star_map_angle: 0 } }] });
  });

  it('builds a mosaic only from an explicit native scale in the saved framing', () => {
    const base = {
      sessionId: 1, objectId: 'M45', objectName: 'M45', raHours: 3.79, decDeg: 24.1,
      startMs: Date.parse('2026-11-06T05:00:00Z'), endMs: Date.parse('2026-11-06T05:30:00Z'),
      filter: null,
    };
    const plan = buildFirmwarePlan([{ ...base, framingSetup: JSON.stringify({ cols: 2, rows: 2, overlap: 0.1, rotationDeg: 12, nativeScale: 2 }) }], 'America/Chicago');
    expect(plan.targets[0].mosaic).toEqual({ scale: 2, angle: 12, starMapAngle: 0 });
    const plain = buildFirmwarePlan([{ ...base, framingSetup: JSON.stringify({ cols: 2, rows: 2, overlap: 0.1, rotationDeg: 12 }) }], 'America/Chicago');
    expect(plain.targets[0].mosaic).toBeUndefined();
  });

  it('keeps a fractional native scale from 1.1 to 2.0 and treats 1.0 as a single frame', () => {
    const base = {
      sessionId: 1, objectId: 'M45', objectName: 'M45', raHours: 3.79, decDeg: 24.1,
      startMs: Date.parse('2026-11-06T05:00:00Z'), endMs: Date.parse('2026-11-06T05:30:00Z'),
      filter: null,
    };
    const withScale = (nativeScale: number) => buildFirmwarePlan([{ ...base, framingSetup: JSON.stringify({ cols: 2, rows: 2, overlap: 0.1, rotationDeg: 0, nativeScale }) }], 'America/Chicago').targets[0].mosaic;
    expect(withScale(1.4)).toEqual({ scale: 1.4, angle: 0, starMapAngle: 0 });
    expect(withScale(1.04)).toBeUndefined();
    expect(withScale(1)).toBeUndefined();
    expect(withScale(3)?.scale).toBe(2);
  });
});

describe('isSamePlan', () => {
  const plan = { name: 'Nebulis plan', date: '2026.11.15', targets: [
    { targetId: 1000000308, name: 'M33', raHours: 1.5, decDegrees: 30.6, lightPollutionFilter: false, startMinute: 1270, durationMinutes: 140 },
    { targetId: 1000000312, name: 'Double Cluster', raHours: 2.3, decDegrees: 57.1, lightPollutionFilter: false, startMinute: 1410, durationMinutes: 70 },
  ] };
  const held = (over: Record<string, unknown> = {}, secondStart = 1410) => ({
    plan_name: 'whatever', update_time_seestar: '2026.11.15',
    list: [
      { target_id: 1000000308, start_min: 1270, duration_min: 140, state: 'complete' },
      { target_id: 1000000312, start_min: secondStart, duration_min: 70, state: 'complete' },
    ],
    ...over,
  });

  it('recognizes the same targets and times, whatever state the telescope reports', () => {
    expect(isSamePlan(held(), plan)).toBe(true);
  });
  it('does not match a different date, start, length, target list or an empty plan', () => {
    expect(isSamePlan(held({ update_time_seestar: '2026.11.16' }), plan)).toBe(false);
    expect(isSamePlan(held({}, 1420), plan)).toBe(false);
    expect(isSamePlan(held({ list: [] }), plan)).toBe(false);
    expect(isSamePlan(null, plan)).toBe(false);
  });
});
