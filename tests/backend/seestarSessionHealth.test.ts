import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const getShareReading = vi.hoisted(() => vi.fn());
const smbGetFile = vi.hoisted(() => vi.fn());
const measureFrame = vi.hoisted(() => vi.fn());

vi.mock('../../server/lib/seestar/nowImaging.js', () => ({ getShareReading }));
vi.mock('../../server/lib/smb.js', () => ({ smbGetFile }));
vi.mock('../../server/lib/frameAnalysis/measure.js', async importOriginal => {
  const real = await importOriginal<typeof import('../../server/lib/frameAnalysis/measure.js')>();
  return { ...real, measureFrame };
});

import { HealthTracker, assessHealth, selectFrames } from '../../server/lib/seestar/sessionHealth';
import type { TelescopeProfile } from '../../server/lib/telescopes';

const point = (starCount: number, fwhm: number | null, elongation = 1.1) => ({ starCount, fwhm, elongation });
/** n frames with the same figures. */
const run = (n: number, starCount: number, fwhm: number | null, elongation = 1.1) => Array.from({ length: n }, () => point(starCount, fwhm, elongation));

describe('reading the trend of the night\'s frames', () => {
  it('says nothing until there are enough frames to compare', () => {
    expect(assessHealth(run(5, 900, 2.1)).status).toBe('unknown');
  });

  it('calls steady frames good', () => {
    const a = assessHealth(run(12, 900, 2.1));
    expect(a).toMatchObject({ status: 'good', reasons: [] });
    expect(a.baseline).toEqual({ fwhm: 2.1, stars: 900 });
  });

  it('suspects the focus when the stars grow but their number holds', () => {
    const a = assessHealth([...run(6, 900, 2.1), ...run(6, 880, 2.8)]);
    expect(a.status).toBe('watch');
    expect(a.reasons).toEqual([{ code: 'focus', percentSofter: 33 }]);
  });

  it('reads falling star counts as cloud, not focus, even though stars also look larger', () => {
    const a = assessHealth([...run(6, 900, 2.1), ...run(6, 500, 2.9)]);
    expect(a.reasons).toEqual([{ code: 'clouds', percentFewer: 44 }]);
    expect(a.status).toBe('watch');
  });

  it('calls heavy cloud poor, and a frame with no stars poor', () => {
    expect(assessHealth([...run(6, 900, 2.1), ...run(6, 300, 3)]).status).toBe('poor');
    expect(assessHealth([...run(6, 900, 2.1), ...run(6, 2, null)])).toMatchObject({ status: 'poor', reasons: [{ code: 'noStars' }] });
  });

  it('notices stretched stars', () => {
    const a = assessHealth([...run(6, 900, 2.1), ...run(6, 900, 2.1, 1.6)]);
    expect(a.reasons).toEqual([{ code: 'trails', elongation: 1.6 }]);
    expect(a.status).toBe('watch');
  });

  it('is not fooled by one bad frame among the last three', () => {
    const a = assessHealth([...run(8, 900, 2.1), point(900, 2.1), point(900, 4.5), point(900, 2.1)]);
    expect(a.status).toBe('good');
  });
});

describe('which frames to measure', () => {
  const frames = (n: number) => Array.from({ length: n }, (_, i) => ({ name: `f${String(i).padStart(3, '0')}.fit`, mtimeMs: i * 30_000, exposureS: 30 }));

  it('takes every frame while the night is short, newest first', () => {
    expect(selectFrames(frames(5), new Set())).toEqual(['f004.fit', 'f003.fit', 'f002.fit', 'f001.fit', 'f000.fit']);
  });

  it('thins a long night to about the points the chart can show, always keeping the first and the latest few', () => {
    const picked = selectFrames(frames(200), new Set());
    expect(picked.length).toBeLessThanOrEqual(52);
    expect(picked.length).toBeGreaterThan(20);
    expect(picked).toContain('f000.fit');
    for (const latest of ['f199.fit', 'f198.fit', 'f197.fit']) expect(picked).toContain(latest);
    expect(picked[0]).toBe('f199.fit');
  });

  it('keeps most of what was measured when the night grows and the spacing widens', () => {
    const at90 = selectFrames(frames(90), new Set());   // every other frame
    const at180 = new Set(selectFrames(frames(180), new Set()));   // every fourth frame
    // The wider spacing is a subset of the narrower one, so frames measured at 90 are still the right ones at 180: only the ones the
    // wider spacing drops are left behind, and nothing already measured is asked for twice.
    const stillWanted = at90.filter(name => at180.has(name));
    expect(stillWanted.length).toBeGreaterThanOrEqual(Math.floor(at90.length / 2) - 1);
    const measured = new Set(at90);
    const stillToDo = selectFrames(frames(180), measured);
    expect(stillToDo.length).toBeLessThan(at180.size - stillWanted.length + 1);
  });

  it('leaves out frames already measured', () => {
    expect(selectFrames(frames(4), new Set(['f003.fit', 'f001.fit']))).toEqual(['f002.fit', 'f000.fit']);
  });
});

describe('the tracker', () => {
  const profile = { id: 'scope-health', kind: 'seestar-s50-pro', hostname: 'seestar.local' } as unknown as TelescopeProfile;
  const night = (n: number, folder = 'NGC 925_sub') => ({
    imaging: true, folder, target: 'NGC 925',
    session: { frames: n, integrationS: n * 30, exposureS: 30, filter: 'IRCUT', lastFrameAt: new Date().toISOString(), secondsSinceLastFrame: 5 },
    frames: Array.from({ length: n }, (_, i) => ({ name: `Light_${i}.fit`, mtimeMs: 1_000_000 + i * 30_000, exposureS: 30 })),
  });
  const metrics = (stars: number, fwhm: number) => ({
    width: 1080, height: 1920, starCount: stars, fwhm, elongation: 1.1, orientation: 0, background: 100, noise: 5, gradient: 0.01,
    peakSNR: 30, streak: null, saturatedFraction: 0, spots: [], ra: null, dec: null,
  });

  beforeEach(() => {
    vi.useFakeTimers();
    getShareReading.mockReset(); smbGetFile.mockReset(); measureFrame.mockReset();
    smbGetFile.mockResolvedValue(Buffer.from('fits'));
    measureFrame.mockReturnValue(metrics(900, 2.1));
  });
  afterEach(() => { vi.useRealTimers(); });

  it('measures a few frames a pass, newest first, and reports how many are left', async () => {
    getShareReading.mockResolvedValue(night(10));
    const t = new HealthTracker(profile);
    t.watch();
    await vi.advanceTimersByTimeAsync(50);
    const first = t.snapshot();
    expect(first.frames).toHaveLength(4);
    expect(first.frames.map(f => f.name)).toEqual(['Light_6.fit', 'Light_7.fit', 'Light_8.fit', 'Light_9.fit']);
    expect(first.pending).toBe(6);
    expect(first.target).toBe('NGC 925');

    await vi.advanceTimersByTimeAsync(20_000);
    await vi.advanceTimersByTimeAsync(20_000);
    const done = t.snapshot();
    expect(done.frames).toHaveLength(10);
    expect(done.pending).toBe(0);
    expect(done.assessment.status).toBe('good');
    t.watch(); // keep it watched for the rest of the test
  });

  it('starts over when the telescope moves to another target', async () => {
    getShareReading.mockResolvedValue(night(5));
    const t = new HealthTracker(profile);
    t.watch();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.snapshot().frames).toHaveLength(4);
    getShareReading.mockResolvedValue(night(3, 'M 31_sub'));
    await vi.advanceTimersByTimeAsync(20_000);
    expect(t.snapshot().frames.map(f => f.name).sort()).toEqual(['Light_0.fit', 'Light_1.fit', 'Light_2.fit']);
  });

  it('skips a frame it cannot read or measure instead of retrying it forever', async () => {
    getShareReading.mockResolvedValue(night(3));
    smbGetFile.mockRejectedValueOnce(new Error('still being written'));
    const t = new HealthTracker(profile);
    t.watch();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.snapshot().frames).toHaveLength(2);
    const calls = smbGetFile.mock.calls.length;
    await vi.advanceTimersByTimeAsync(20_000);
    expect(smbGetFile.mock.calls.length).toBe(calls);
    expect(t.snapshot().pending).toBe(0);
  });

  it('stops reading the share once nobody has looked for a while', async () => {
    getShareReading.mockResolvedValue(night(2));
    const t = new HealthTracker(profile);
    t.watch();
    await vi.advanceTimersByTimeAsync(50);
    const reads = getShareReading.mock.calls.length;
    await vi.advanceTimersByTimeAsync(200_000);
    const after = getShareReading.mock.calls.length;
    await vi.advanceTimersByTimeAsync(100_000);
    expect(getShareReading.mock.calls.length).toBe(after);
    expect(after).toBeGreaterThanOrEqual(reads);
  });

  it('reports a share it cannot read', async () => {
    getShareReading.mockRejectedValue(new Error('SMB connection failed'));
    const t = new HealthTracker(profile);
    t.watch();
    await vi.advanceTimersByTimeAsync(50);
    expect(t.snapshot()).toMatchObject({ frames: [], error: 'SMB connection failed' });
  });
});
