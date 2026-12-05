import { describe, it, expect } from 'vitest';
import { estimateSignalToNoise, type SnrFrame } from '../../server/lib/library/signalToNoise';

const frame = (filter: string, snr: number | null, exposureSec = 300, rejected = false): SnrFrame => ({ filter, exposureSec, snr, rejected });

describe('signal-to-noise reached and hours left', () => {
  it('adds frames the way a stack adds them: the root of the sum of squares', () => {
    const [ha] = estimateSignalToNoise([frame('Ha', 3), frame('Ha', 4)], 100);
    expect(ha).toMatchObject({ filter: 'Ha', snr: 5, frames: 2, measuredFrames: 2, exposureSec: 600 });
  });

  it('works out the hours left from what the median second brings', () => {
    // Each 300 s frame brings 10² = 100: 1200 per hour. Reached 20 (4 frames), goal 50: 2500 - 400 = 2100 more.
    const [l] = estimateSignalToNoise([10, 10, 10, 10].map(s => frame('L', s)), 50);
    expect(l).toMatchObject({ snr: 20, perHour: 1200, hoursLeft: 1.8 });
    // Reached: nothing left.
    expect(estimateSignalToNoise([frame('L', 60)], 50)[0].hoursLeft).toBe(0);
  });

  it('leaves rejected frames out, and counts unmeasured ones at the median rate', () => {
    const [oiii] = estimateSignalToNoise([frame('OIII', 6), frame('OIII', 8, 300, true), frame('OIII', null)], 100);
    expect(oiii).toMatchObject({ frames: 2, measuredFrames: 1 });
    // The unmeasured frame counts as the median frame: 36 + 36.
    expect(oiii.snr).toBeCloseTo(Math.sqrt(72), 1);
  });

  it('keeps one figure per filter, and says nothing about hours without a measured frame', () => {
    const out = estimateSignalToNoise([frame('Ha', 5), frame('', null), frame('L', 2, 60)], 30);
    expect(out.map(f => f.filter)).toEqual(['Ha', 'L', null]);
    expect(out[2]).toMatchObject({ snr: 0, hoursLeft: null, perHour: null });
  });

  it('is not thrown by one great or one foggy frame', () => {
    const steady = [7, 7, 7, 7, 7].map(s => frame('Ha', s));
    const [withFog] = estimateSignalToNoise([...steady, frame('Ha', 0.5)], 100);
    const [withGreat] = estimateSignalToNoise([...steady, frame('Ha', 40)], 100);
    expect(withFog.perHour).toBe(588);
    expect(withGreat.perHour).toBe(588);
  });
});
