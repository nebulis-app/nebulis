import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  evaluate, heldUpBy, quietChecks, stackHoldTiming, stackMonitorTiming, startStackMonitor, startWatch, WATCH_LIMIT_ARCMIN, watchTiming, type WatchState,
} from '../../server/lib/seestar/native/watchdog.js';
import type { ScopeLink } from '../../server/lib/seestar/scopeLink.js';

const ok = { offsetArcmin: 1, dropped: 0, stacked: 10, stackWorking: true };

describe('run watch rules', () => {
  it('finds nothing wrong with a run that is on target and stacking', () => {
    expect(evaluate(ok, null)).toEqual({ moved: false, dropping: false, stackEnded: false });
    expect(evaluate({ ...ok, stacked: 13 }, { dropped: 0, stacked: 10 })).toEqual({ moved: false, dropping: false, stackEnded: false });
  });

  it('calls the mount moved only beyond the limit', () => {
    expect(evaluate({ ...ok, offsetArcmin: WATCH_LIMIT_ARCMIN }, null).moved).toBe(false);
    expect(evaluate({ ...ok, offsetArcmin: WATCH_LIMIT_ARCMIN + 0.1 }, null).moved).toBe(true);
    expect(evaluate({ ...ok, offsetArcmin: null }, null).moved).toBe(false);
  });

  it('calls the stack dropping when frames were dropped and none were added, not when it still grows', () => {
    expect(evaluate({ ...ok, dropped: 3, stacked: 10 }, { dropped: 0, stacked: 10 }).dropping).toBe(true);
    // A few frames dropped in cloud while the stack keeps growing is normal.
    expect(evaluate({ ...ok, dropped: 3, stacked: 13 }, { dropped: 0, stacked: 10 }).dropping).toBe(false);
    // One or two rejected frames since the stack last grew is normal, even with nothing added (30 s frames, 30 s checks).
    expect(evaluate({ ...ok, dropped: 1, stacked: 10 }, { dropped: 0, stacked: 10 }).dropping).toBe(false);
    expect(evaluate({ ...ok, dropped: 2, stacked: 10 }, { dropped: 0, stacked: 10 }).dropping).toBe(false);
    // The first reading has nothing to compare with.
    expect(evaluate({ ...ok, dropped: 9, stacked: 10 }, null).dropping).toBe(false);
  });

  it('says the stack ended only when the scope says it is not working', () => {
    expect(evaluate({ ...ok, stackWorking: false }, null).stackEnded).toBe(true);
    expect(evaluate({ ...ok, stackWorking: null }, null).stackEnded).toBe(false);
  });
});

describe('stack monitor rules', () => {
  it('counts only checks that find the stack gone', () => {
    expect(quietChecks(0, { working: false, stacked: 10 }, 10)).toBe(1);
    expect(quietChecks(2, { working: false, stacked: null }, null)).toBe(3);
  });

  it('starts again at any sign of life', () => {
    expect(quietChecks(2, { working: true, stacked: 10 }, 10)).toBe(0);
    // It says it is not working, but the frames keep coming: believe the frames.
    expect(quietChecks(2, { working: false, stacked: 11 }, 10)).toBe(0);
  });

  it('learns nothing from a check that says nothing', () => {
    expect(quietChecks(2, { working: null, stacked: null }, 10)).toBe(2);
  });
});

describe('stack monitor', () => {
  const fakeLink = (read: () => unknown) => ({ request: async () => ({ result: read() }) }) as unknown as ScopeLink;
  const timing = { ...stackMonitorTiming };
  beforeEach(() => { stackMonitorTiming.intervalMs = 5; stackMonitorTiming.endedAfterChecks = 3; });
  afterEach(() => { Object.assign(stackMonitorTiming, timing); });
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  it('reports each reading so the run can show the telescope\'s own frame counts', async () => {
    const readings: Array<{ stacked: number | null; dropped: number | null; working: boolean | null }> = [];
    const stop = startStackMonitor({
      link: fakeLink(() => ({ View: { state: 'working', Stack: { state: 'working', stacked_frame: 12, dropped_frame: 1 } } })),
      isCurrent: () => true,
      onEnded: () => undefined,
      onReading: reading => readings.push(reading),
    });
    await wait(20);
    stop();
    expect(readings[0]).toEqual({ stacked: 12, dropped: 1, working: true });
  });

  it('ends the run only after several checks in a row find the stack gone, with the time it first went', async () => {
    let ended: string | null = null;
    const stop = startStackMonitor({ link: fakeLink(() => ({ View: { state: 'working' } })), isCurrent: () => true, onEnded: at => { ended = at; } });
    await wait(60);
    stop();
    expect(ended).not.toBeNull();
    expect(Number.isFinite(Date.parse(ended ?? ''))).toBe(true);
  });

  it('never ends a run whose stack is working, even with odd moments between frames', async () => {
    let ended = false;
    let n = 0;
    const link = fakeLink(() => ({ View: { Stack: { state: ++n % 3 === 0 ? 'working' : 'frame_complete', stacked_frame: n } } }));
    const stop = startStackMonitor({ link, isCurrent: () => true, onEnded: () => { ended = true; } });
    await wait(60);
    stop();
    expect(ended).toBe(false);
  });

  const job = (stacked: number, target = 'M 42') => ({ View: { state: 'working', target_name: target, Stack: { state: 'working', stacked_frame: stacked, dropped_frame: 0 } } });
  /** Runs the monitor over these replies, the last one for good, and says whether it saw somebody else's stack. */
  const replacedBy = async (...replies: unknown[]): Promise<boolean> => {
    let replaced = false;
    let next = 0;
    const stop = startStackMonitor({
      link: fakeLink(() => replies[Math.min(next++, replies.length - 1)]), isCurrent: () => true, 
      onEnded: () => undefined, onReplaced: () => { replaced = true; },
    });
    await wait(60);
    stop();
    return replaced;
  };

  it('notices a stack another app started: the count goes back, or the target changes', async () => {
    expect(await replacedBy(job(12), job(1))).toBe(true);
    expect(await replacedBy(job(2), job(3, 'M 31'))).toBe(true);
  });

  it('takes its own stack for its own', async () => {
    expect(await replacedBy(job(2), job(2), job(3))).toBe(false);
    expect(await replacedBy(job(2, 'Target'), job(3, ''))).toBe(false);
  });

  it('reads the frame counts more often than it judges the stack', async () => {
    stackMonitorTiming.intervalMs = 10_000;
    stackMonitorTiming.countsIntervalMs = 5;
    const readings: Array<number | null> = [];
    const stop = startStackMonitor({ link: fakeLink(() => job(7)), isCurrent: () => true, onEnded: () => undefined, onReading: r => readings.push(r.stacked) });
    await wait(30);
    stop();
    expect(readings[0]).toBe(7);
  });

  it('says nothing while the telescope does not answer', async () => {
    let ended = false;
    const link = { request: async () => { throw new Error('no answer'); } } as unknown as ScopeLink;
    const stop = startStackMonitor({ link, isCurrent: () => true, onEnded: () => { ended = true; } });
    await wait(40);
    stop();
    expect(ended).toBe(false);
  });

  it('stays quiet once its run is over', async () => {
    let ended = false;
    const stop = startStackMonitor({ link: fakeLink(() => ({})), isCurrent: () => false, onEnded: () => { ended = true; } });
    await wait(40);
    stop();
    expect(ended).toBe(false);
  });
});

/** One reply of a telescope mid-run: its stack job, and whichever step of the view is also working. */
const mid = (state: string | null, stacked = 10, dropped = 0, step?: string) => ({
  View: {
    state: 'working', mode: 'star',
    ...(state === null ? {} : { Stack: { state, stacked_frame: stacked, dropped_frame: dropped } }),
    ...(step ? { [step]: { state: 'working' } } : {}),
  },
});

describe('steps that hold the stack up', () => {
  it('knows a focus run, a slew, a plate solve and darks, inside the view or beside it', () => {
    for (const step of ['AutoFocus', 'FocuserMove', 'AutoGoto', 'AutoGotoStep', 'ScopeGoto', 'PlateSolve', 'DarkLibrary']) {
      expect(heldUpBy(mid('cancel', 10, 0, step)), step).toBe(true);
      expect(heldUpBy({ ...mid('cancel'), [step]: { state: 'working' } }), step).toBe(true);
    }
  });

  it('does not count a finished step, the stack itself, or a reply that says nothing', () => {
    expect(heldUpBy({ View: { state: 'working', AutoFocus: { state: 'complete' }, Stack: { state: 'working' }, ContinuousExposure: { state: 'working' } } })).toBe(false);
    expect(heldUpBy({})).toBe(false);
    expect(heldUpBy(undefined)).toBe(false);
  });
});

describe('a run with an autofocus in the middle', () => {
  const saved = { watch: watchTiming.intervalMs, monitor: { ...stackMonitorTiming }, grace: stackHoldTiming.graceMs };
  beforeEach(() => { watchTiming.intervalMs = 5; stackMonitorTiming.intervalMs = 5; stackMonitorTiming.endedAfterChecks = 3; stackHoldTiming.graceMs = 60; });
  afterEach(() => { watchTiming.intervalMs = saved.watch; Object.assign(stackMonitorTiming, saved.monitor); stackHoldTiming.graceMs = saved.grace; });
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms));

  /** A telescope that gives each reply once, then the last one for good. */
  const scripted = (replies: unknown[], tracking = true) => {
    let next = 0;
    const asked: string[] = [];
    const link = {
      request: async (method: string) => {
        asked.push(method);
        if (method === 'iscope_get_app_state') return { result: replies[Math.min(next++, replies.length - 1)] };
        return { result: method === 'get_device_state' ? { mount: { tracking } } : {} };
      },
    } as unknown as ScopeLink;
    return { link, asked };
  };
  const watchStates = async (replies: unknown[], ms: number): Promise<WatchState[]> => {
    const states: WatchState[] = [];
    const stop = startWatch({ link: scripted(replies).link, baseline: null, isCurrent: () => true, onState: s => states.push(s) });
    await wait(ms);
    stop();
    expect(states.length).toBeGreaterThanOrEqual(replies.length);
    return states;
  };
  const monitorEnds = async (replies: unknown[], ms: number): Promise<boolean> => {
    let ended = false;
    const stop = startStackMonitor({ link: scripted(replies).link, isCurrent: () => true, onEnded: () => { ended = true; } });
    await wait(ms);
    stop();
    return ended;
  };

  it('does not say the stack ended between two frames', async () => {
    const states = await watchStates([mid('working'), mid('frame_complete', 11), mid('working', 11)], 60);
    expect(states.some(s => s.stackEnded)).toBe(false);
    expect(await monitorEnds([mid('frame_complete')], 60)).toBe(false);
  });

  it('says nothing about a stack an autofocus stopped, nor while it comes back', async () => {
    const states = await watchStates([mid('working'), mid('cancel', 10, 0, 'AutoFocus'), mid('cancel'), mid('working', 10), mid('working', 11)], 80);
    expect(states.some(s => s.stackEnded || s.dropping)).toBe(false);
  });

  it('forgets the frames the autofocus cost, and still counts the ones dropped after it', async () => {
    const states = await watchStates([mid('working'), mid('working', 10, 5, 'AutoFocus'), mid('working', 10, 6), mid('working', 10, 9)], 80);
    expect(states.slice(0, 3).some(s => s.dropping)).toBe(false);
    expect(states[3].dropping).toBe(true);
  });

  it('keeps the run through an autofocus longer than the checks that would end it, whether or not the stack is reported', async () => {
    expect(await monitorEnds([mid('cancel', 10, 0, 'AutoFocus')], 100)).toBe(false);
    expect(await monitorEnds([mid(null, 0, 0, 'AutoFocus')], 100)).toBe(false);
  });

  it('still reports a stack that never comes back, and ends the run', async () => {
    const replies = [mid('working'), mid('cancel', 10, 0, 'AutoFocus'), mid('cancel')];
    const states = await watchStates(replies, 200);
    expect(states[2].stackEnded).toBe(false);
    expect(states[states.length - 1].stackEnded).toBe(true);
    expect(await monitorEnds(replies, 200)).toBe(true);
  });

  it('says whether dawn has come with each check', async () => {
    const states: WatchState[] = [];
    const stop = startWatch({ link: scripted([mid('working', 10, 0)]).link, baseline: null, isCurrent: () => true, isDawn: () => true, onState: s => states.push(s) });
    await wait(60);
    stop();
    expect(states[0]).toMatchObject({ dawn: true, dropping: false });
  });

  it('keeps tracking on during the autofocus', async () => {
    const { link, asked } = scripted([mid('cancel', 10, 0, 'AutoFocus')], false);
    const states: WatchState[] = [];
    const stop = startWatch({ link, baseline: null, isCurrent: () => true, onState: s => states.push(s) });
    await wait(60);
    stop();
    expect(asked).toContain('scope_set_track_state');
    expect(states[states.length - 1]).toMatchObject({ trackingRestored: true, stackEnded: false });
  });
});
