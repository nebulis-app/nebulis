import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { evaluate, quietChecks, stackMonitorTiming, startStackMonitor, WATCH_LIMIT_ARCMIN } from '../../server/lib/seestar/native/watchdog.js';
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
