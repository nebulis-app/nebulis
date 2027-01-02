import { describe, it, expect, vi } from 'vitest';
import { estimateSignalToNoise, objectSignalToNoise, snrFrames, type SnrFrame } from '../../server/lib/library/signalToNoise';

const frame = (filter: string, snr: number | null, exposureSec = 300, rejected = false, panel: string | null = null): SnrFrame => ({ filter, exposureSec, snr, rejected, panel });
const shots = (count: number, panel: string | null, snr: number | null) => Array.from({ length: count }, () => frame('Ha', snr, 300, false, panel));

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

describe('on a mosaic', () => {
  it('gives what each panel has, and the hours for all of them', () => {
    // Four panels of 5 frames at 10² each: 500 per panel, not 2000. Goal 50: 2000 missing in each, at 1200 per hour.
    const [ha] = estimateSignalToNoise(['1-1', '1-2', '2-1', '2-2'].flatMap(p => shots(5, p, 10)), 50);
    expect(ha).toMatchObject({ snr: 22.4, perHour: 1200, hoursLeft: 6.7, frames: 20, measuredFrames: 20 });
  });

  it('does not let a deep panel make up for a short one', () => {
    const [ha] = estimateSignalToNoise([...shots(100, '1-1', 10), ...shots(5, '1-2', 10)], 50);
    expect(ha.snr).toBeCloseTo(Math.sqrt((2500 + 500) / 2), 1);
    expect(ha.hoursLeft).toBe(1.7);
    expect(estimateSignalToNoise([...shots(25, '1-1', 10), ...shots(25, '1-2', 10)], 50)[0]).toMatchObject({ snr: 50, hoursLeft: 0 });
  });

  it('asks the same hours of a panel that shows only the faint edge, or where nothing could be measured', () => {
    const plain = estimateSignalToNoise([...shots(5, '1-1', 10), ...shots(5, '1-2', 10)], 50);
    expect(estimateSignalToNoise([...shots(5, '1-1', 10), ...shots(5, '1-2', 1)], 50)).toEqual(plain);
    expect(estimateSignalToNoise([...shots(5, '1-1', 10), ...shots(5, '1-2', null)], 50)[0]).toMatchObject({ snr: 22.4, hoursLeft: plain[0].hoursLeft });
  });

  it('counts a hazy frame for little within its panel', () => {
    const [ha] = estimateSignalToNoise([...shots(5, '1-1', 10), ...shots(5, '1-2', 10), ...shots(1, '1-2', 1)], 50);
    expect(ha.snr).toBeCloseTo(Math.sqrt((500 + 501) / 2), 1);
  });

  it('adds two layouts of panels up, and does not take them for one mosaic of four', () => {
    const one = [...shots(5, 'S50|1-1', 10), ...shots(5, 'S50|1-2', 10)];
    const other = [...shots(10, 'DWARF|1', 5), ...shots(10, 'DWARF|2', 5)];
    // 500 and 250 per panel. Both layouts are short by 1750 in each of two panels, at the faster telescope's rate.
    const [ha] = estimateSignalToNoise([...one, ...other], 50);
    expect(ha.snr).toBeCloseTo(Math.sqrt(750), 1);
    expect(ha).toMatchObject({ perHour: 1200, hoursLeft: 2.9 });
  });

  it('counts frames with no panel for every panel, and one panel alone as an ordinary object', () => {
    const [ha] = estimateSignalToNoise([...shots(5, '1-1', 10), ...shots(5, '1-2', 10), ...shots(5, null, 10)], 50);
    expect(ha.snr).toBeCloseTo(Math.sqrt(1000), 1);
    expect(estimateSignalToNoise(shots(5, '1-1', 10), 50)).toEqual(estimateSignalToNoise(shots(5, null, 10), 50));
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
// Panel names are tested with the library in mosaicGoal.test.ts.
vi.mock('../../server/lib/library/mosaicLayout', () => ({
  layoutOfKey: (key: string) => key.slice(0, Math.max(0, key.lastIndexOf('|'))),
  panelKeysOf: (objectId: string) => (relPath: string, fileName: string) => `${objectId}|${relPath}|${fileName}`,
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

  it('asks for the panel of each frame by its path and name', async () => {
    lib.frames = [{ path: 'M31_mosaic/run/a.fit', kept: true, snr: 5 }];
    expect((await snrFrames(['M31_mosaic'])).map(f => f.panel)).toEqual(['M31_mosaic|M31_mosaic/run/a.fit|a.fit']);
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
