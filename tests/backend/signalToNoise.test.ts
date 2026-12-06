import { describe, it, expect, vi } from 'vitest';
import { estimateSignalToNoise, objectSignalToNoise, snrFrames, type SnrFrame } from '../../server/lib/library/signalToNoise';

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

// ─── Reading the library (the frame report and the saved headers, mocked) ───

const lib = vi.hoisted(() => ({
  generation: 1,
  reports: 0,
  frames: [] as Array<{ path: string; kept: boolean; snr: number | null }>,
}));

vi.mock('../../server/lib/telescopes', () => ({ getSettingsData: () => ({ snrGoal: 100 }) }));
vi.mock('../../server/lib/frameAnalysis/cache', () => ({ frameAnalysisGeneration: () => lib.generation }));
vi.mock('../../server/lib/frameAnalysis/service', () => ({
  buildSessionReport: () => {
    lib.reports++;
    return { frames: lib.frames.map(f => ({ path: f.path, kept: f.kept, metrics: f.snr === null ? null : { target: { snr: f.snr } } })) };
  },
}));
vi.mock('../../server/lib/library/integration', () => ({
  NO_FILTER: '',
  getFilterAliasMap: () => new Map(),
  normalizeFilterName: (raw: string | null) => raw ?? '',
  listSubFrames: () => lib.frames.map(f => ({ relPath: f.path, night: '2026-10-01' })),
  readSubFrameHeaders: async (paths: string[]) => new Map(paths.map(p => [p, { rawFilter: 'Ha', exposureSec: 300 }])),
}));

describe('the frames read from the library', () => {
  it('leaves out frames Frame Analysis graded bad, and counts one the user kept anyway', async () => {
    // The report's `kept` is isFrameKept: a graded-bad frame is not kept unless the user said keep.
    lib.frames = [
      { path: 'M16/a.fit', kept: true, snr: 6 },
      { path: 'M16/b.fit', kept: false, snr: 30 }, // graded bad, no review
      { path: 'M16/c.fit', kept: true, snr: 8 }, // graded bad, kept by the user
    ];
    const frames = await snrFrames(['M16']);
    expect(frames.map(f => f.rejected)).toEqual([false, true, false]);
    const [ha] = estimateSignalToNoise(frames, 100);
    expect(ha).toMatchObject({ filter: 'Ha', frames: 2, snr: 10 });
  });

  it('keeps an estimate until Frame Analysis measures more', async () => {
    lib.frames = [{ path: 'M17/a.fit', kept: true, snr: 5 }];
    const before = lib.reports;
    expect((await objectSignalToNoise('M17')).filters[0].snr).toBe(5);
    lib.frames = [{ path: 'M17/a.fit', kept: true, snr: 12 }];
    expect((await objectSignalToNoise('M17')).filters[0].snr).toBe(5);
    expect(lib.reports).toBe(before + 1);
    lib.generation++;
    expect((await objectSignalToNoise('M17')).filters[0].snr).toBe(12);
  });
});
