import { describe, expect, it } from 'vitest';
import { outlastsNight, plainEvents, storageMinutesLeft, targetWindow } from '../../src/lib/sessionForecast';

const T0 = Date.parse('2026-11-05T01:00:00Z');
const point = (hours: number, alt: number) => ({ time: new Date(T0 + hours * 3600_000).toISOString(), alt });
const curve = [point(0, 20), point(1, 40), point(2, 70), point(3, 45), point(4, 25), point(5, 10)];

describe('how long a target stays worth shooting', () => {
  it('finds the peak and when it next drops below the limit', () => {
    const span = targetWindow(curve, T0 + 2 * 3600_000, 30);
    expect(span?.altNow).toBe(70);
    expect(span?.peakAlt).toBe(70);
    expect(span?.peakAt).toBe(T0 + 2 * 3600_000);
    expect(span?.dropsAt).toBe(T0 + 4 * 3600_000);
    expect(span?.risesAt).toBeNull();
  });

  it('says when it climbs high enough if it is low now', () => {
    const span = targetWindow(curve, T0, 30);
    expect(span?.risesAt).toBe(T0 + 3600_000);
    expect(span?.dropsAt).toBeNull();
  });

  it('has no drop time for a target that stays up all night', () => {
    expect(targetWindow([point(0, 50), point(1, 60), point(2, 55)], T0 + 3600_000, 30)?.dropsAt).toBeNull();
  });

  it('has no current height outside the night, and no answer without a curve', () => {
    expect(targetWindow(curve, T0 + 24 * 3600_000, 30)?.altNow).toBeNull();
    expect(targetWindow([], T0, 30)).toBeNull();
  });
});

describe('whether the telescope lasts the night', () => {
  const end = T0 + 4 * 3600_000;

  it('says how early it runs out', () => {
    expect(outlastsNight(200, T0, end)).toEqual({ kind: 'short', at: T0 + 200 * 60_000, shortMin: 40 });
  });

  it('is fine when it outlasts the night', () => {
    expect(outlastsNight(300, T0, end)).toEqual({ kind: 'outlasts' });
  });

  it('does not guess without readings or after the night', () => {
    expect(outlastsNight(null, T0, end).kind).toBe('unknown');
    expect(outlastsNight(100, T0, null).kind).toBe('unknown');
    expect(outlastsNight(100, end + 1, end).kind).toBe('unknown');
  });

  it('works out the storage from how fast it has been filling', () => {
    expect(storageMinutesLeft([{ at: T0, freeGb: 41 }, { at: T0 + 10 * 60_000, freeGb: 40 }])).toBe(400);
  });

  it('needs a few minutes of readings and a real drop', () => {
    expect(storageMinutesLeft([{ at: T0, freeGb: 41 }, { at: T0 + 60_000, freeGb: 40 }])).toBeNull();
    expect(storageMinutesLeft([{ at: T0, freeGb: 41 }, { at: T0 + 10 * 60_000, freeGb: 41 }])).toBeNull();
    expect(storageMinutesLeft([{ at: T0, freeGb: null }])).toBeNull();
  });
});

describe('the telescope events in plain words', () => {
  const event = (name: string, state: string | null) => ({ at: '2026-11-05T01:00:00Z', event: name, state, detail: null });

  it('turns a run of frames into one line with a count, and drops the stack saying working around them', () => {
    const out = plainEvents([event('Stack', 'frame_complete'), event('Stack', 'working'), event('Stack', 'frame_complete'), event('Stack', 'working'), event('Stack', 'frame_complete')], 5);
    expect(out).toEqual([{ at: '2026-11-05T01:00:00Z', kind: 'frames', count: 3 }]);
  });

  it('names a job and how it went, and marks a failure', () => {
    expect(plainEvents([event('AutoFocus', 'fail')], 5)).toEqual([{ at: '2026-11-05T01:00:00Z', kind: 'job', subject: 'autofocus', state: 'failed', failed: true }]);
  });

  it('leaves out what has no plain name, rather than showing it raw', () => {
    expect(plainEvents([event('Sleep', 'working'), event('Mystery', 'complete'), event('View', 'odd_state')], 5)).toEqual([]);
  });

  it('keeps to the limit', () => {
    expect(plainEvents([event('View', 'cancel'), event('AutoGoto', 'complete'), event('PlateSolve', 'complete')], 2)).toHaveLength(2);
  });
});
