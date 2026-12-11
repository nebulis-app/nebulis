import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getShareReading = vi.hoisted(() => vi.fn());
const smbGetFile = vi.hoisted(() => vi.fn());
const measureFrame = vi.hoisted(() => vi.fn());
const nativeImagingState = vi.hoisted(() => vi.fn());
const startNativeImaging = vi.hoisted(() => vi.fn());
const stopNativeImaging = vi.hoisted(() => vi.fn());
const lastNativeRequest = vi.hoisted(() => vi.fn());
const startNativeAutofocus = vi.hoisted(() => vi.fn());
const nativeAutofocusState = vi.hoisted(() => vi.fn());
const cancelNativeAutofocus = vi.hoisted(() => vi.fn());
const readFocuser = vi.hoisted(() => vi.fn());
const stopView = vi.hoisted(() => vi.fn());
const moveFocuser = vi.hoisted(() => vi.fn());
const getTelemetry = vi.hoisted(() => vi.fn());
const readRunningPlan = vi.hoisted(() => vi.fn());
const stopFirmwarePlan = vi.hoisted(() => vi.fn());
const sendFirmwarePlan = vi.hoisted(() => vi.fn());

vi.mock('../../server/lib/seestar/nowImaging.js', () => ({ getShareReading }));
vi.mock('../../server/lib/smb.js', () => ({ smbGetFile }));
vi.mock('../../server/lib/frameAnalysis/measure.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/frameAnalysis/measure.js')>();
  return { ...real, measureFrame };
});
vi.mock('../../server/lib/seestar/native/imagingService.js', () => ({ nativeImagingState, startNativeImaging, stopNativeImaging, lastNativeRequest }));
vi.mock('../../server/lib/seestar/native/commands.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/seestar/native/commands.js')>();
  return { ...real, readFocuser, moveFocuser, stopView };
});
vi.mock('../../server/lib/seestar/telemetry.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/seestar/telemetry.js')>();
  return { ...real, getTelemetry };
});
vi.mock('../../server/lib/seestar/native/planHandoff.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/seestar/native/planHandoff.js')>();
  return { ...real, readRunningPlan, stopFirmwarePlan, sendFirmwarePlan };
});
vi.mock('../../server/lib/siteTimeZone.js', () => ({ activeSiteTimeZone: () => 'America/Chicago' }));
vi.mock('../../server/lib/seestar/native/autofocusService.js', () => ({ startNativeAutofocus, nativeAutofocusState, cancelNativeAutofocus }));

import { assessDrift, bestSize, retryWaitMinutes, type DriftInput, type GuardPoint } from '../../server/lib/seestar/focusGuardLogic';
import night_ from './fixtures/focusGuardNight.json';
import {
  FOCUS_GUARD_DEFAULTS, focusGuardConfigPatchSchema, getFocusGuardConfig, resetFocusGuardConfig, saveFocusGuardConfig,
} from '../../server/lib/seestar/focusGuardConfig';
import { focusGuardState, guardTiming, resetFocusGuards, startFocusGuard, stopFocusGuard } from '../../server/lib/seestar/focusGuard';
import type { TelescopeProfile } from '../../server/lib/telescopes';
import type { ScopeLink } from '../../server/lib/seestar/scopeLink';

const pts = (n: number, starCount: number, fwhm: number | null, elongation: number | null = 1.1): GuardPoint[] => Array.from({ length: n }, () => ({ starCount, fwhm, elongation }));
/** Frames for the pure judgment: [first] sharp frames, then [later]. Three are judged at once, a size 25% over the sharpest is a drift. */
const input = (frames: GuardPoint[], over: Partial<DriftInput> = {}): DriftInput => ({ frames, confirmFrames: 3, softerPercent: 25, priorBest: null, tempChangeC: 4, ...over });

describe('reading focus drift', () => {
  it('waits when there are too few measurable frames', () => {
    expect(assessDrift(input(pts(7, 900, 2.0))).kind).toBe('collecting');
    expect(assessDrift(input([...pts(5, 900, 2.0), ...pts(3, 900, null)])).kind).toBe('collecting');
  });

  it('calls stars of the same size steady', () => {
    expect(assessDrift(input([...pts(5, 900, 2.0), ...pts(3, 880, 2.1)]))).toMatchObject({ kind: 'steady', percentSofter: 5 });
  });

  it('calls bigger stars with the same number a drift, at the limit and over it', () => {
    expect(assessDrift(input([...pts(5, 900, 2.0), ...pts(3, 890, 2.5)]))).toMatchObject({ kind: 'drift', baseline: 2, recent: 2.5, percentSofter: 25 });
    expect(assessDrift(input([...pts(5, 900, 2.0), ...pts(3, 890, 2.49)])).kind).toBe('steady');
  });

  it('reads fewer stars as cloud, never as a reason to refocus', () => {
    expect(assessDrift(input([...pts(5, 900, 2.0), ...pts(3, 500, 3.2)])).kind).toBe('cloud');
    expect(assessDrift(input([...pts(5, 900, 2.0), ...pts(3, 3, 3.2)])).kind).toBe('cloud');
  });

  it('compares the star count with the frames just before, so a count that grew in the night does not hide cloud', () => {
    // Stars doubled as the target rose, then nearly half went: against the start (400) 500 still looks fine, against just before (900) it is cloud.
    const frames = [...pts(5, 400, 2.0), ...pts(10, 900, 2.0), ...pts(3, 500, 3.0)];
    expect(assessDrift(input(frames)).kind).toBe('cloud');
  });

  it('is not fooled by one blurred frame among the newest', () => {
    const recent = [{ starCount: 900, fwhm: 2.0 }, { starCount: 900, fwhm: 4.5 }, { starCount: 900, fwhm: 2.1 }];
    expect(assessDrift(input([...pts(5, 900, 2.0), ...recent])).kind).toBe('steady');
  });

  it('judges against the sharpest the stars have been, not against how the night began', () => {
    // The night starts soft (2.6), sharpens to 2.0 as the target climbs, then slides back to 2.6: 30% over the best, though 0% over the start.
    const frames = [...pts(5, 900, 2.6), ...pts(10, 900, 2.0), ...pts(3, 900, 2.6)];
    expect(assessDrift(input(frames))).toMatchObject({ kind: 'drift', baseline: 2, recent: 2.6, percentSofter: 30 });
    expect(bestSize(frames.slice(0, -3), 3)).toBe(2);
  });

  it('keeps the sharpest size from before a refocus as the yardstick', () => {
    const frames = [...pts(5, 900, 2.5), ...pts(3, 900, 2.6)];
    expect(assessDrift(input(frames)).kind).toBe('steady');
    expect(assessDrift(input(frames, { priorBest: 2.0 }))).toMatchObject({ kind: 'drift', baseline: 2 });
  });

  it('does not call stretched stars a focus problem', () => {
    expect(assessDrift(input([...pts(5, 900, 2.0, 1.1), ...pts(3, 890, 3.0, 1.5)]))).toMatchObject({ kind: 'trails' });
  });

  it('holds back a size change when the telescope has not changed temperature, and acts once it has', () => {
    const frames = [...pts(5, 900, 2.0), ...pts(3, 890, 2.8)];
    expect(assessDrift(input(frames, { tempChangeC: 0.5 })).kind).toBe('seeing');
    expect(assessDrift(input(frames, { tempChangeC: -3 })).kind).toBe('drift');
    // A temperature that cannot be read does not hold anything back.
    expect(assessDrift(input(frames, { tempChangeC: null })).kind).toBe('drift');
  });

  it('doubles the retry wait up to fifteen minutes', () => {
    expect([0, 1, 2, 3, 4].map(a => retryWaitMinutes(2, a))).toEqual([2, 4, 8, 15, 15]);
  });
});

/** Two real nights, replayed the way the guard reads them: a check about every four frames (two minutes), two drifts in a row to act. */
describe('replaying real nights', () => {
  type Row = { at: string; starCount: number; fwhm: number | null; elongation: number | null; tempC: number };
  const replay = (rows: Row[]) => {
    const start = rows[0].tempC;
    let streak = 0;
    for (let n = 8; n <= rows.length; n += 4) {
      const verdict = assessDrift({ frames: rows.slice(0, n), confirmFrames: 3, softerPercent: 25, priorBest: null, tempChangeC: rows[n - 1].tempC - start });
      streak = verdict.kind === 'drift' ? streak + 1 : 0;
      if (streak >= 2) return rows[n - 1].at;
    }
    return null;
  };

  it('refocuses the M74 night when the cooling telescope let the stars grow, close to when the person refocused by hand', () => {
    const at = replay((night_ as Record<string, Row[]>).M74);
    expect(at).not.toBeNull();
    // The stars passed the limit at 02:12 UTC and the hand refocus was at 02:24: the guard would have acted in between.
    expect(Date.parse(at as string)).toBeGreaterThan(Date.parse('2026-11-15T02:11:00Z'));
    expect(Date.parse(at as string)).toBeLessThan(Date.parse('2026-11-15T02:24:00Z'));
  });

  it('leaves the UFO Galaxy night alone, when the stars only got sharper as the target rose', () => {
    expect(replay((night_ as Record<string, Row[]>).UFO)).toBeNull();
  });
});

describe('focus guard settings', () => {
  const id = 'focus-guard-settings-test';
  afterEach(() => { resetFocusGuardConfig(id); });

  it('gives the defaults until something is saved, then keeps what was saved', () => {
    expect(getFocusGuardConfig(id)).toEqual(FOCUS_GUARD_DEFAULTS);
    saveFocusGuardConfig(id, { softerPercent: 40, retries: 5 });
    expect(getFocusGuardConfig(id)).toEqual({ ...FOCUS_GUARD_DEFAULTS, softerPercent: 40, retries: 5 });
    expect(resetFocusGuardConfig(id)).toEqual(FOCUS_GUARD_DEFAULTS);
    expect(getFocusGuardConfig(id)).toEqual(FOCUS_GUARD_DEFAULTS);
  });

  it('refuses values outside the range and settings it does not know', () => {
    expect(focusGuardConfigPatchSchema.safeParse({ softerPercent: 2 }).success).toBe(false);
    expect(focusGuardConfigPatchSchema.safeParse({ retries: 99 }).success).toBe(false);
    expect(focusGuardConfigPatchSchema.safeParse({ cooldownMin: 12.5 }).success).toBe(false);
    expect(focusGuardConfigPatchSchema.safeParse({ nonsense: 1 }).success).toBe(false);
    expect(focusGuardConfigPatchSchema.safeParse({ softerPercent: 30 }).success).toBe(true);
  });
});

describe('the focus guard at work', () => {
  const id = 'guard-scope';
  const profile = { id } as unknown as TelescopeProfile;
  const link = {} as ScopeLink;
  const request = { target: { name: 'M81', raHours: 9.9, decDegrees: 69.1 }, exposureS: 30, lightPollutionFilter: false, autofocus: true, dither: true };
  /** Size and star count of each frame by name. */
  let figures: Record<string, { starCount: number; fwhm: number | null; elongation?: number | null }>;
  let names: string[];
  let folder = 'M81_sub';
  let focusOutcomes: Array<'done' | 'no-stars' | 'failed'>;

  const frame = (n: number) => `Light_M81_${String(n).padStart(3, '0')}.fit`;
  const publish = (list: string[]) => { names = list; };
  /** Frames 1..n: the first five sharp, then [later] for the rest. */
  const night = (n: number, later: { starCount: number; fwhm: number | null; elongation?: number | null }) => {
    publish(Array.from({ length: n }, (_, i) => frame(i + 1)));
    figures = {};
    names.forEach((name, i) => { figures[name] = i < 5 ? { starCount: 900, fwhm: 2.0 } : later; });
  };
  const tick = async (times = 1) => { for (let i = 0; i < times; i++) await vi.advanceTimersByTimeAsync(guardTiming.tickMs); };
  /** The drift the guard acts on: seen on one check, then again on a later check with newer frames. */
  const drift = async (later: { starCount: number; fwhm: number | null; elongation?: number | null }) => {
    night(10, later);
    await tick();
    night(13, later);
    await tick();
  };

  beforeEach(() => {
    vi.useFakeTimers();
    guardTiming.tickMs = 1000; guardTiming.pollMs = 10; guardTiming.focusTimeoutMs = 5000;
    resetFocusGuards();
    figures = {}; names = []; focusOutcomes = [];
    getShareReading.mockReset(); smbGetFile.mockReset(); measureFrame.mockReset();
    nativeImagingState.mockReset(); startNativeImaging.mockReset(); stopNativeImaging.mockReset(); lastNativeRequest.mockReset();
    startNativeAutofocus.mockReset(); nativeAutofocusState.mockReset(); cancelNativeAutofocus.mockReset();
    readFocuser.mockReset(); moveFocuser.mockReset(); stopView.mockReset(); stopView.mockResolvedValue({}); getTelemetry.mockReset();
    readRunningPlan.mockReset(); stopFirmwarePlan.mockReset(); sendFirmwarePlan.mockReset();
    readRunningPlan.mockResolvedValue(null); stopFirmwarePlan.mockResolvedValue({}); sendFirmwarePlan.mockResolvedValue({});
    folder = 'M81_sub';
    readFocuser.mockResolvedValue(null); moveFocuser.mockResolvedValue({});
    // No temperature by default: it holds nothing back. A test that cares sets one.
    getTelemetry.mockRejectedValue(new Error('no telemetry'));
    getShareReading.mockImplementation(async () => ({ folder, frames: names.map((name, i) => ({ name, mtimeMs: i, exposureS: 30 })) }));
    smbGetFile.mockImplementation(async (path: string) => Buffer.from(path.split('/').pop() ?? ''));
    measureFrame.mockImplementation((buf: Buffer) => ({ ...figures[buf.toString()] }));
    nativeImagingState.mockReturnValue({ running: true, phase: 'stacking', planet: null });
    lastNativeRequest.mockReturnValue(request);
    // As the real service: a stopped run reads as stopped until a start gets through.
    stopNativeImaging.mockImplementation(async () => { nativeImagingState.mockReturnValue({ running: false, phase: 'stopped', planet: null }); });
    startNativeImaging.mockImplementation(async () => { nativeImagingState.mockReturnValue({ running: true, phase: 'stacking', planet: null }); });
    let current: { running: boolean; phase: string; outcome: string | null } = { running: false, phase: 'idle', outcome: null };
    startNativeAutofocus.mockImplementation(async () => {
      const next = focusOutcomes.shift() ?? 'done';
      current = next === 'done' ? { running: false, phase: 'done', outcome: 'focused' } : { running: false, phase: 'failed', outcome: next === 'no-stars' ? 'no-stars' : null };
    });
    nativeAutofocusState.mockImplementation(() => current);
    saveFocusGuardConfig(id, { retries: 2, retryWaitMin: 1, cooldownMin: 5, maxRefocuses: 2 });
  });

  afterEach(() => {
    resetFocusGuards();
    resetFocusGuardConfig(id);
    vi.useRealTimers();
  });

  it('stops, focuses and starts the same run again when the stars soften', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });

    expect(stopNativeImaging).toHaveBeenCalledTimes(1);
    expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
    // The focus is fresh, so the restart does not focus a second time; everything else is as the person asked.
    expect(startNativeImaging).toHaveBeenCalledWith(id, link, { ...request, autofocus: false });
    expect(stopNativeImaging.mock.invocationCallOrder[0]).toBeLessThan(startNativeAutofocus.mock.invocationCallOrder[0]);
    expect(startNativeAutofocus.mock.invocationCallOrder[0]).toBeLessThan(startNativeImaging.mock.invocationCallOrder[0]);
    expect(focusGuardState(id)).toMatchObject({ enabled: true, phase: 'collecting', refocusCount: 1, lastRefocusPercent: 40 });
  });

  it('does nothing while the stars hold their size', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    night(10, { starCount: 890, fwhm: 2.1 });
    await tick(3);
    expect(stopNativeImaging).not.toHaveBeenCalled();
    expect(focusGuardState(id)).toMatchObject({ phase: 'watching', refocusCount: 0, cloudy: false });
  });

  it('leaves cloud alone: fewer stars is not a reason to refocus', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    night(10, { starCount: 400, fwhm: 3.4 });
    await tick(2);
    expect(stopNativeImaging).not.toHaveBeenCalled();
    expect(focusGuardState(id).cloudy).toBe(true);
  });

  it('ignores frames that were there before it started', async () => {
    night(10, { starCount: 880, fwhm: 2.8 });
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await tick(2);
    expect(stopNativeImaging).not.toHaveBeenCalled();
    expect(focusGuardState(id)).toMatchObject({ phase: 'collecting', frames: { have: 0 } });
  });

  it('retries a focus that finds no stars, waiting longer each time, and then starts again', async () => {
    focusOutcomes = ['no-stars', 'no-stars', 'done'];
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
    expect(focusGuardState(id).phase).toBe('waiting');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(startNativeAutofocus).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(120_000);
    expect(startNativeAutofocus).toHaveBeenCalledTimes(3);
    expect(startNativeImaging).toHaveBeenCalledTimes(1);
    expect(focusGuardState(id).refocusCount).toBe(1);
  });

  it('gives up when every try fails, puts the focuser back and starts the stack again, and says why', async () => {
    readFocuser.mockResolvedValue(1051);
    focusOutcomes = ['no-stars', 'no-stars', 'no-stars'];
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(startNativeAutofocus).toHaveBeenCalledTimes(3);
    // The night is not left stopped: the focuser goes back to where it was and the same run starts again at the old focus.
    expect(moveFocuser).toHaveBeenCalledWith(link, 1051);
    expect(startNativeImaging).toHaveBeenCalledTimes(1);
    expect(startNativeImaging).toHaveBeenCalledWith(id, link, { ...request, autofocus: false });
    expect(moveFocuser.mock.invocationCallOrder[0]).toBeLessThan(startNativeImaging.mock.invocationCallOrder[0]);
    expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'noStars', resumed: true, enabled: true });
  });

  it('gives up at the time limit even with tries left', async () => {
    saveFocusGuardConfig(id, { retries: 8, retryWaitMin: 15, maxRecoveryMin: 5 });
    focusOutcomes = ['failed', 'failed'];
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
    expect(startNativeImaging).toHaveBeenCalledTimes(1);
    expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'timeout', resumed: true });
  });

  it('leaves the telescope stopped, and says so, only when even starting again fails', async () => {
    focusOutcomes = ['failed', 'failed', 'failed'];
    startNativeImaging.mockRejectedValue(new Error('camera busy'));
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    await vi.advanceTimersByTimeAsync(15 * 60_000);
    expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'restartFailed', resumed: false });
  });

  it('does not start the run again when the person stops it while the guard waits', async () => {
    focusOutcomes = ['no-stars', 'done'];
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(focusGuardState(id).phase).toBe('waiting');
    stopFocusGuard(id);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
    expect(startNativeImaging).not.toHaveBeenCalled();
    expect(focusGuardState(id)).toMatchObject({ enabled: false, phase: 'off' });
  });

  it('reports a restart that keeps failing instead of pretending the run is back', async () => {
    startNativeImaging.mockRejectedValue(new Error('camera busy'));
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(startNativeImaging).toHaveBeenCalledTimes(4);
    expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'restartFailed' });
  });

  it('tries the start again after one failure, and goes on watching', async () => {
    startNativeImaging.mockRejectedValueOnce(new Error('socket closed'));
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(focusGuardState(id).phase).toBe('refocusing');
    await vi.advanceTimersByTimeAsync(30_000);
    expect(startNativeImaging).toHaveBeenCalledTimes(2);
    expect(focusGuardState(id)).toMatchObject({ phase: 'collecting', refocusCount: 1 });
  });

  it('does not start again when the person stops the guard between tries', async () => {
    startNativeImaging.mockRejectedValue(new Error('socket closed'));
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    stopFocusGuard(id);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(startNativeImaging).toHaveBeenCalledTimes(1);
  });

  it('ends quietly when the run is over', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    nativeImagingState.mockReturnValue({ running: false, phase: 'stopped', planet: null });
    await tick();
    expect(focusGuardState(id).phase).toBe('off');
    expect(stopNativeImaging).not.toHaveBeenCalled();
  });

  it('keeps to the cooldown and the cap on refocuses', async () => {
    saveFocusGuardConfig(id, { cooldownMin: 5, maxRefocuses: 1 });
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(focusGuardState(id).refocusCount).toBe(1);

    // New frames since the refocus drift again, but not yet five minutes on: held off by the cooldown.
    const base = names.length;
    publish([...names, ...Array.from({ length: 10 }, (_, i) => frame(base + i + 1))]);
    names.slice(base).forEach((name, i) => { figures[name] = i < 5 ? { starCount: 900, fwhm: 2.0 } : { starCount: 880, fwhm: 3.0 }; });
    await tick();
    expect(stopNativeImaging).toHaveBeenCalledTimes(1);

    // Past the cooldown it would act, but the run has used its one refocus: the guard stops and says so.
    const more = names.length;
    publish([...names, ...Array.from({ length: 4 }, (_, i) => frame(more + i + 1))]);
    names.slice(more).forEach(name => { figures[name] = { starCount: 880, fwhm: 3.0 }; });
    await vi.advanceTimersByTimeAsync(5 * 60_000);
    expect(stopNativeImaging).toHaveBeenCalledTimes(1);
    expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'maxRefocuses' });
  });

  it('does not act on one drifting check: the next must agree, on newer frames', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    night(10, { starCount: 880, fwhm: 2.8 });
    await tick();
    expect(stopNativeImaging).not.toHaveBeenCalled();
    // Nothing new has come in: the same frames read again are not a second opinion.
    await tick(3);
    expect(stopNativeImaging).not.toHaveBeenCalled();
    night(13, { starCount: 880, fwhm: 2.8 });
    await tick();
    expect(stopNativeImaging).toHaveBeenCalledTimes(1);
  });

  it('forgets a drift that went away before the next check', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    night(10, { starCount: 880, fwhm: 2.8 });
    await tick();
    night(13, { starCount: 880, fwhm: 2.0 });
    await tick();
    night(16, { starCount: 880, fwhm: 2.8 });
    await tick();
    expect(stopNativeImaging).not.toHaveBeenCalled();
  });

  it('leaves bigger stars alone while the telescope has not changed temperature, and says why', async () => {
    getTelemetry.mockResolvedValue({ power: { cpuTempC: 24 } });
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(stopNativeImaging).not.toHaveBeenCalled();
    expect(focusGuardState(id)).toMatchObject({ phase: 'watching', hold: 'seeing' });
  });

  it('acts on bigger stars once the telescope has cooled since the start', async () => {
    getTelemetry.mockResolvedValueOnce({ power: { cpuTempC: 31 } });
    getTelemetry.mockResolvedValue({ power: { cpuTempC: 27 } });
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(stopNativeImaging).toHaveBeenCalledTimes(1);
  });

  it('leaves stretched stars alone: that is wind or tracking, not focus', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8, elongation: 1.6 });
    expect(stopNativeImaging).not.toHaveBeenCalled();
    expect(focusGuardState(id).hold).toBe('trails');
  });

  it('says whether a refocus made the stars smaller', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    expect(focusGuardState(id).refocusCount).toBe(1);
    // The new stack's first frames are as soft as before: the focus did not help.
    const base = names.length;
    publish([...names, ...Array.from({ length: 3 }, (_, i) => frame(base + i + 1))]);
    names.slice(base).forEach(name => { figures[name] = { starCount: 880, fwhm: 2.75 }; });
    await tick();
    expect(focusGuardState(id).lastRefocusHelped).toBe(false);
  });

  it('says so when the stars did come back smaller', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    const base = names.length;
    publish([...names, ...Array.from({ length: 3 }, (_, i) => frame(base + i + 1))]);
    names.slice(base).forEach(name => { figures[name] = { starCount: 900, fwhm: 2.0 }; });
    await tick();
    expect(focusGuardState(id).lastRefocusHelped).toBe(true);
  });

  it('judges a refocus against the best the stars were, not against the new normal', async () => {
    saveFocusGuardConfig(id, { cooldownMin: 5, maxRefocuses: 4 });
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await drift({ starCount: 880, fwhm: 2.8 });
    // After the refocus every frame is 2.7: not sharper than before, and 35% over the best the night had (2.0). It must still read as drift.
    const base = names.length;
    publish([...names, ...Array.from({ length: 10 }, (_, i) => frame(base + i + 1))]);
    names.slice(base).forEach(name => { figures[name] = { starCount: 880, fwhm: 2.7 }; });
    await tick();
    expect(focusGuardState(id)).toMatchObject({ phase: 'watching', percentSofter: 35 });
  });

  it('warns when it cannot see any frames, since a guard that sees nothing is not watching', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await tick(2);
    expect(focusGuardState(id).warning).toBeNull();
    await tick(2);
    expect(focusGuardState(id).warning).toBe('noFrames');
  });

  it('does not warn that it cannot see frames while the telescope has not started stacking (arm, go to, solve, focus, or a plan waiting)', async () => {
    publish([]);
    getTelemetry.mockResolvedValue({ activity: { stack: null }, power: {}, mount: {}, settings: [] });
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await tick(8);
    expect(focusGuardState(id).warning).toBeNull();
    // Stacking begins and still nothing is saved: now it is a real problem, after the same three checks.
    getTelemetry.mockResolvedValue({ activity: { stack: { state: 'working' } }, power: {}, mount: {}, settings: [] });
    await tick(2);
    expect(focusGuardState(id).warning).toBeNull();
    await tick(1);
    expect(focusGuardState(id).warning).toBe('noFrames');
  });

  it('starts counting again when the stack stops, so a refocus or a slew between targets is not held against the guard', async () => {
    publish([]);
    getTelemetry.mockResolvedValue({ activity: { stack: { state: 'working' } }, power: {}, mount: {}, settings: [] });
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await tick(2);
    getTelemetry.mockResolvedValue({ activity: { stack: null }, power: {}, mount: {}, settings: [] });
    await tick(1);
    getTelemetry.mockResolvedValue({ activity: { stack: { state: 'working' } }, power: {}, mount: {}, settings: [] });
    await tick(2);
    expect(focusGuardState(id).warning).toBeNull();
  });

  it('reads the frames of its own run that are already in a plan\'s next folder, and skips the ones from before it started', async () => {
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    // The plan moves on to another object. Three frames there are from an earlier night; four were taken since the guard started.
    folder = 'M82_sub';
    const old = ['Light_M82_old1.fit', 'Light_M82_old2.fit', 'Light_M82_old3.fit'];
    const fresh = ['Light_M82_new1.fit', 'Light_M82_new2.fit', 'Light_M82_new3.fit', 'Light_M82_new4.fit'];
    figures = {};
    [...old, ...fresh].forEach(name => { figures[name] = { starCount: 900, fwhm: 2.0 }; });
    getShareReading.mockImplementation(async () => ({
      folder,
      frames: [...old.map(name => ({ name, mtimeMs: 1, exposureS: 30 })), ...fresh.map(name => ({ name, mtimeMs: Date.now() + 1000, exposureS: 30 }))],
    }));
    await tick(2);
    expect(focusGuardState(id).frames.have).toBe(4);
  });

  it('warns when the telescope share cannot be read', async () => {
    getShareReading.mockRejectedValue(new Error('share down'));
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await tick(2);
    expect(focusGuardState(id).warning).toBe('shareUnreadable');
  });

  it('does not read the frames of an earlier run as its own when the first listing failed', async () => {
    getShareReading.mockRejectedValueOnce(new Error('share down'));
    // The first listing fails, so what was there before the guard is unknown. These ten are from before.
    night(10, { starCount: 880, fwhm: 2.8 });
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    await tick(3);
    expect(stopNativeImaging).not.toHaveBeenCalled();
    expect(focusGuardState(id)).toMatchObject({ phase: 'collecting', frames: { have: 0 } });
  });

  it('warns when frames stop arriving', async () => {
    guardTiming.stallMs = 3000;
    publish([]);
    startFocusGuard(id, profile, link);
    await vi.advanceTimersByTimeAsync(0);
    night(10, { starCount: 890, fwhm: 2.1 });
    await tick();
    expect(focusGuardState(id).warning).toBeNull();
    await tick(4);
    expect(focusGuardState(id).warning).toBe('stalled');
    guardTiming.stallMs = 10 * 60_000;
  });

  describe('on a telescope plan', () => {
    const planItem = (id: number, name: string, start: number, duration: number, extra: Record<string, unknown> = {}) => ({
      target_id: id, target_name: name, alias_name: name, target_ra_dec: [2.5, 40.25], lp_filter: false, start_min: start, duration_min: duration, skip: false, ...extra,
    });
    /** 01:10 CST on Nov 15 is minute 1510 of the plan dated Nov 14: the third block is on, the fourth is still to come. */
    const heldPlan = (state = 'working') => ({
      state,
      plan: {
        update_time_seestar: '2026.11.14', plan_name: 'Nebulis plan', plan_target_af: false, viewplan_gohome: true,
        list: [
          planItem(1000000001, 'Triangulum Galaxy', 1270, 140, { state: 'complete' }),
          planItem(1000000002, 'Double Cluster', 1410, 70, { state: 'complete' }),
          planItem(1000000003, 'Salt and Pepper', 1480, 80, { state: 'working' }),
          planItem(1000000004, "Bode's Galaxy", 1560, 180),
        ],
      },
    });
    const startOnPlan = async () => {
      vi.setSystemTime(new Date('2026-11-15T07:10:00Z'));
      readRunningPlan.mockResolvedValue(heldPlan());
      nativeImagingState.mockReturnValue({ running: false, phase: 'idle', planet: null });
      publish([]);
      startFocusGuard(id, profile, link, 'plan');
      await vi.advanceTimersByTimeAsync(0);
    };

    it('says it is watching a plan, and not a run', async () => {
      await startOnPlan();
      expect(focusGuardState(id)).toMatchObject({ enabled: true, mode: 'plan', phase: 'collecting' });
    });

    it('stops the plan, refocuses and sends the rest of the plan again when the stars soften', async () => {
      await startOnPlan();
      await drift({ starCount: 880, fwhm: 2.8 });
      expect(stopFirmwarePlan).toHaveBeenCalledTimes(1);
      expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
      // The running block and the one to come, as they were planned: the blocks already done are not sent again.
      expect(sendFirmwarePlan).toHaveBeenCalledTimes(1);
      expect(sendFirmwarePlan).toHaveBeenCalledWith(
        link,
        {
          name: 'Nebulis plan', date: '2026.11.14',
          targets: [
            { targetId: 1000000003, name: 'Salt and Pepper', raHours: 2.5, decDegrees: 40.25, lightPollutionFilter: false, startMinute: 1480, durationMinutes: 80 },
            { targetId: 1000000004, name: "Bode's Galaxy", raHours: 2.5, decDegrees: 40.25, lightPollutionFilter: false, startMinute: 1560, durationMinutes: 180 },
          ],
        },
        { autofocusEachTarget: false, goHomeWhenDone: true },
      );
      expect(stopFirmwarePlan.mock.invocationCallOrder[0]).toBeLessThan(startNativeAutofocus.mock.invocationCallOrder[0]);
      expect(startNativeAutofocus.mock.invocationCallOrder[0]).toBeLessThan(sendFirmwarePlan.mock.invocationCallOrder[0]);
      // It is a plan, not a Nebulis run: the run's own stop and start are never used.
      expect(stopNativeImaging).not.toHaveBeenCalled();
      expect(startNativeImaging).not.toHaveBeenCalled();
      expect(focusGuardState(id)).toMatchObject({ enabled: true, mode: 'plan', phase: 'collecting', refocusCount: 1 });
    });

    // Autofocus with no view up starts one and leaves it running, and the telescope refuses a plan while it does.
    it('ends the view the focus ran in before sending the plan again', async () => {
      await startOnPlan();
      await drift({ starCount: 880, fwhm: 2.8 });
      expect(stopView).toHaveBeenCalledWith(link);
      expect(startNativeAutofocus.mock.invocationCallOrder[0]).toBeLessThan(stopView.mock.invocationCallOrder[0]);
      expect(stopView.mock.invocationCallOrder[0]).toBeLessThan(sendFirmwarePlan.mock.invocationCallOrder[0]);
    });

    it('leaves the plan alone while the stars hold their size', async () => {
      await startOnPlan();
      night(10, { starCount: 890, fwhm: 2.1 });
      await tick(3);
      expect(stopFirmwarePlan).not.toHaveBeenCalled();
      expect(focusGuardState(id)).toMatchObject({ phase: 'watching', refocusCount: 0 });
    });

    it('ends quietly once the plan is no longer working', async () => {
      await startOnPlan();
      readRunningPlan.mockResolvedValue(heldPlan('complete'));
      await tick();
      expect(focusGuardState(id).phase).toBe('off');
      expect(stopFirmwarePlan).not.toHaveBeenCalled();
    });

    it('keeps watching when the telescope cannot be asked about the plan for a moment', async () => {
      await startOnPlan();
      readRunningPlan.mockRejectedValueOnce(new Error('timeout'));
      await tick();
      expect(focusGuardState(id).enabled).toBe(true);
      expect(focusGuardState(id).phase).not.toBe('off');
    });

    it('starts again on the next target: the last target\'s frames are not the yardstick for this one', async () => {
      await startOnPlan();
      night(10, { starCount: 890, fwhm: 2.0 });
      await tick();
      // The plan moves on. Another object, another folder, and stars that are simply bigger there. That is not a drift.
      folder = 'M82_sub';
      publish(Array.from({ length: 12 }, (_, i) => `Light_M82_${String(i + 1).padStart(3, '0')}.fit`));
      figures = {};
      names.forEach(name => { figures[name] = { starCount: 890, fwhm: 3.2 }; });
      await tick(3);
      expect(stopFirmwarePlan).not.toHaveBeenCalled();
      expect(focusGuardState(id)).toMatchObject({ phase: 'collecting', baselineFwhm: null });
    });

    describe('for a mosaic', () => {
      const startsAtMs = Date.parse('2026-11-15T07:00:00Z');
      const startOnMosaic = async () => {
        vi.setSystemTime(new Date('2026-11-15T07:10:00Z'));
        readRunningPlan.mockResolvedValue(heldPlan());
        nativeImagingState.mockReturnValue({ running: false, phase: 'idle', planet: null });
        // Frames carry real times here: whether a frame is from an earlier visit is told by them.
        getShareReading.mockImplementation(async () => ({ folder, frames: names.map(name => ({ name, mtimeMs: written[name] ?? Date.now(), exposureS: 10 })) }));
        publish([]);
        folder = 'A_sub';
        written = {};
        startFocusGuard(id, profile, link, 'plan', { startsAtMs });
        await vi.advanceTimersByTimeAsync(0);
      };
      let written: Record<string, number> = {};
      const onPanel = (panel: string, from: number, to: number, fwhm: number) => {
        folder = `${panel}_sub`;
        const added = Array.from({ length: to - from + 1 }, (_, i) => `Light_${panel}_${String(from + i).padStart(3, '0')}.fit`);
        added.forEach(name => { written[name] ??= Date.now() + 1; figures[name] = { starCount: 900, fwhm }; });
        publish([...names.filter(n => n.startsWith(`Light_${panel}_`)), ...added]);
      };
      /** Twelve frames on a panel, seen over two checks, after the check that notices the move. */
      const visit = async (panel: string, from: number, fwhm: number, keep: string[] = []) => {
        publish(keep);
        onPanel(panel, from, from, fwhm);
        await tick();
        onPanel(panel, from + 1, from + 9, fwhm);
        await tick();
        onPanel(panel, from + 10, from + 12, fwhm);
        await tick();
        return [...names];
      };

      it('focuses once at the start, does not count it, and goes on watching', async () => {
        await startOnMosaic();
        await tick();
        expect(startNativeAutofocus).not.toHaveBeenCalled();
        onPanel('A', 1, 1, 2.0);
        await tick();
        await tick();
        expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
        expect(sendFirmwarePlan).toHaveBeenCalledTimes(1);
        expect(focusGuardState(id)).toMatchObject({ enabled: true, refocusCount: 0, lastRefocusPercent: null });
        await visit('A', 2, 2.0, [...names]);
        expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
      });

      it('keeps watching when the focus at the start fails, with the focuser put back and the plan sent again', async () => {
        await startOnMosaic();
        readFocuser.mockResolvedValue(1051);
        focusOutcomes = ['failed', 'failed', 'failed'];
        onPanel('A', 1, 1, 2.0);
        await tick();
        await vi.advanceTimersByTimeAsync(5 * 60_000);
        expect(moveFocuser).toHaveBeenCalledWith(link, 1051);
        expect(sendFirmwarePlan).toHaveBeenCalledTimes(1);
        expect(focusGuardState(id).enabled).toBe(true);
        expect(focusGuardState(id).phase).not.toBe('stopped');
      });

      it('sees a slow drift: a panel visited for the first time is judged against the mosaic so far', async () => {
        await startOnMosaic();
        onPanel('A', 1, 1, 2.0);
        await tick();
        await visit('A', 2, 2.0, [...names]);
        vi.setSystemTime(Date.now() + 30 * 60_000);
        // Every frame of B is soft, so B on its own would look steady.
        await visit('B', 1, 2.8);
        onPanel('B', 14, 16, 2.8);
        await tick();
        expect(startNativeAutofocus).toHaveBeenCalledTimes(2);
        expect(focusGuardState(id)).toMatchObject({ refocusCount: 1, lastRefocusPercent: 40 });
      });

      it('judges a panel it returns to against its own best, and does not read its earlier frames again', async () => {
        await startOnMosaic();
        onPanel('A', 1, 1, 3.0);
        await tick();
        const a = await visit('A', 2, 3.0, [...names]);
        vi.setSystemTime(Date.now() + 30 * 60_000);
        await visit('B', 1, 2.9);
        vi.setSystemTime(Date.now() + 30 * 60_000);
        const readBefore = smbGetFile.mock.calls.filter(c => String(c[0]).includes('A_sub')).length;
        // A is 3.1 again: its own best is 3.0, so it is steady.
        await visit('A', 20, 3.1, a);
        expect(startNativeAutofocus).toHaveBeenCalledTimes(1);
        expect(focusGuardState(id)).toMatchObject({ phase: 'watching', baselineFwhm: 3 });
        const read = smbGetFile.mock.calls.filter(c => String(c[0]).includes('A_sub')).slice(readBefore).map(c => String(c[0]));
        expect(read.length).toBe(13);
        expect(read.some(path => path.includes('Light_A_005'))).toBe(false);
      });

      it('waits for a plan that has not started yet, and ends when it has had time to', async () => {
        await startOnMosaic();
        resetFocusGuards();
        readRunningPlan.mockResolvedValue(heldPlan('idle'));
        startFocusGuard(id, profile, link, 'plan', { startsAtMs: Date.now() + 60_000 });
        await vi.advanceTimersByTimeAsync(0);
        await tick(5);
        expect(focusGuardState(id).phase).toBe('collecting');
        vi.setSystemTime(Date.now() + 12 * 60_000);
        await tick();
        expect(focusGuardState(id).phase).toBe('off');
      });
    });

    it('does not refocus when the running block is nearly over', async () => {
      vi.setSystemTime(new Date('2026-11-15T07:10:00Z'));
      const nearlyOver = heldPlan();
      nearlyOver.plan.list = [planItem(1000000003, 'Salt and Pepper', 1480, 31, { state: 'working' })];
      readRunningPlan.mockResolvedValue(nearlyOver);
      nativeImagingState.mockReturnValue({ running: false, phase: 'idle', planet: null });
      publish([]);
      startFocusGuard(id, profile, link, 'plan');
      await vi.advanceTimersByTimeAsync(0);
      await drift({ starCount: 880, fwhm: 2.8 });
      expect(stopFirmwarePlan).not.toHaveBeenCalled();
    });

    it('puts the focuser back and sends the plan again when every focus try fails', async () => {
      readFocuser.mockResolvedValue(1051);
      focusOutcomes = ['no-stars', 'no-stars', 'no-stars'];
      await startOnPlan();
      await drift({ starCount: 880, fwhm: 2.8 });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(startNativeAutofocus).toHaveBeenCalledTimes(3);
      expect(moveFocuser).toHaveBeenCalledWith(link, 1051);
      expect(sendFirmwarePlan).toHaveBeenCalledTimes(1);
      expect(moveFocuser.mock.invocationCallOrder[0]).toBeLessThan(sendFirmwarePlan.mock.invocationCallOrder[0]);
      expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'noStars', resumed: true });
    });

    it('leaves the plan stopped, and says so, only when sending it again fails', async () => {
      sendFirmwarePlan.mockRejectedValue(new Error('refused'));
      await startOnPlan();
      stopFirmwarePlan.mockImplementation(async () => { readRunningPlan.mockResolvedValue(heldPlan('cancel')); });
      await drift({ starCount: 880, fwhm: 2.8 });
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(sendFirmwarePlan).toHaveBeenCalledTimes(4);
      expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'restartFailed', resumed: false });
    });

    it('does not send the plan twice when the telescope took it but the reply was lost', async () => {
      await startOnPlan();
      stopFirmwarePlan.mockImplementation(async () => { readRunningPlan.mockResolvedValue(heldPlan('cancel')); });
      sendFirmwarePlan.mockImplementation(async () => { readRunningPlan.mockResolvedValue(heldPlan()); throw new Error('timeout'); });
      await drift({ starCount: 880, fwhm: 2.8 });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(sendFirmwarePlan).toHaveBeenCalledTimes(1);
      expect(focusGuardState(id)).toMatchObject({ phase: 'collecting', refocusCount: 1 });
    });

    it('sends nothing blind while the telescope cannot be read, and sends once it can', async () => {
      await startOnPlan();
      stopFirmwarePlan.mockImplementation(async () => { readRunningPlan.mockResolvedValue(heldPlan('cancel')); });
      sendFirmwarePlan.mockImplementationOnce(async () => { readRunningPlan.mockRejectedValue(new Error('unreachable')); throw new Error('socket closed'); });
      await drift({ starCount: 880, fwhm: 2.8 });
      await vi.advanceTimersByTimeAsync(30_000);
      expect(sendFirmwarePlan).toHaveBeenCalledTimes(1);
      readRunningPlan.mockResolvedValue(heldPlan('cancel'));
      await vi.advanceTimersByTimeAsync(120_000);
      expect(sendFirmwarePlan).toHaveBeenCalledTimes(2);
      expect(focusGuardState(id).phase).toBe('collecting');
    });

    it('says when the plan could not be stopped, and sends nothing', async () => {
      stopFirmwarePlan.mockRejectedValue(new Error('busy'));
      await startOnPlan();
      await drift({ starCount: 880, fwhm: 2.8 });
      expect(startNativeAutofocus).not.toHaveBeenCalled();
      expect(sendFirmwarePlan).not.toHaveBeenCalled();
      expect(focusGuardState(id)).toMatchObject({ phase: 'stopped', stoppedReason: 'stopFailed' });
    });

    it('does not send the plan again when the person stops it while the guard waits to retry', async () => {
      focusOutcomes = ['no-stars', 'done'];
      await startOnPlan();
      await drift({ starCount: 880, fwhm: 2.8 });
      expect(focusGuardState(id).phase).toBe('waiting');
      stopFocusGuard(id);
      await vi.advanceTimersByTimeAsync(10 * 60_000);
      expect(sendFirmwarePlan).not.toHaveBeenCalled();
    });

    it('judges the stars after the plan comes back against the best they were before it', async () => {
      await startOnPlan();
      await drift({ starCount: 880, fwhm: 2.8 });
      const base = names.length;
      publish([...names, ...Array.from({ length: 10 }, (_, i) => frame(base + i + 1))]);
      names.slice(base).forEach(name => { figures[name] = { starCount: 880, fwhm: 2.7 }; });
      await tick();
      expect(focusGuardState(id)).toMatchObject({ phase: 'watching', percentSofter: 35 });
    });
  });
});
