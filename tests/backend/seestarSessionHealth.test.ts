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

import { HealthTracker, assessHealth, assessRun, selectFrames } from '../../server/lib/seestar/sessionHealth';
import { dawnOf, isAfterDawn } from '../../server/lib/seestar/skyConditions';
import dawnRun from '../fixtures/session-health/dawn-run.json';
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

describe('grading a finished run', () => {
  const START = Date.parse('2026-12-22T04:00:00Z');
  /** Frames a minute apart, from the figures of each. */
  const timed = (points: Array<ReturnType<typeof point>>) => points.map((p, i) => ({ ...p, at: new Date(START + i * 60_000).toISOString() }));

  it('does not call a good run poor because dawn washed out its last frames', () => {
    // A real run that went on past dawn: about 400 stars until 5:45 AM, none by 6:18.
    const dawn = Date.parse('2026-12-22T11:55:00Z');
    expect(assessHealth(dawnRun).status).toBe('poor');
    // What is left to say is what happened in the dark: stars a little stretched for some twenty minutes before 5:20.
    expect(assessRun(dawnRun, dawn)).toMatchObject({ status: 'watch', reasons: [{ code: 'trails', percentOfRun: 25 }], dawnAt: '2026-12-22T11:55:00.000Z' });
  });

  it('says nothing of dawn when the stars held, or when the run ended before it', () => {
    const steady = timed(run(20, 900, 2.1));
    expect(assessRun(steady, START + 10 * 60_000).dawnAt).toBeNull();
    expect(assessRun(steady, START + 60 * 60_000).dawnAt).toBeNull();
  });

  it('grades by how much of the run was bad, not by how it ended', () => {
    const cloudy = (bad: number) => assessRun(timed([...run(100 - bad, 900, 2.1), ...run(bad, 200, 2.4)]), null);
    expect(cloudy(5)).toMatchObject({ status: 'good', reasons: [] });
    expect(cloudy(30)).toMatchObject({ status: 'watch', reasons: [{ code: 'clouds' }] });
    expect(cloudy(60)).toMatchObject({ status: 'poor', reasons: [{ code: 'clouds' }] });
    const cleared = assessRun(timed([...run(40, 900, 2.1), ...run(40, 200, 2.4), ...run(20, 900, 2.1)]), null);
    expect(cleared.status).toBe('watch');
    expect(cleared.reasons[0].percentOfRun).toBeGreaterThan(35);
    expect(cleared.reasons[0].percentOfRun).toBeLessThan(45);
  });

  it('weighs frames by the time they stand for, since the latest are measured more closely together', () => {
    // An hour and a half at one frame every three minutes, then ten cloudy minutes at one every 20 s.
    const frames = [
      ...Array.from({ length: 30 }, (_, i) => ({ ...point(900, 2.1), at: new Date(START + i * 180_000).toISOString() })),
      ...Array.from({ length: 30 }, (_, i) => ({ ...point(200, 2.4), at: new Date(START + 90 * 60_000 + i * 20_000).toISOString() })),
    ];
    expect(assessRun(frames, null).status).toBe('good');
  });

  it('does not grade a short run on one or two bad frames', () => {
    expect(assessRun(timed([...run(5, 900, 2.1), ...run(2, 900, 2.1, 1.6)]), null).status).toBe('good');
  });

  it('gives no grade to a run that was all after dawn', () => {
    const frames = timed([...run(6, 300, 2.1), ...run(6, 5, null)]);
    expect(assessRun(frames, START - 60_000)).toMatchObject({ status: 'unknown', reasons: [], dawnAt: new Date(START - 60_000).toISOString() });
  });

  it('knows the hours after dawn from the evening, and across the 7 AM change of night', () => {
    const site = { latitude: 36.1, longitude: -97.9, timezone: 'America/Chicago' };
    const at = (time: string) => isAfterDawn(site, new Date(`2026-12-22T${time}:00Z`));
    const dawn = dawnOf(site, new Date('2026-12-22T06:00:00Z'))!.getTime();
    expect(isAfterDawn(site, new Date(dawn - 60_000))).toBe(false);
    expect(isAfterDawn(site, new Date(dawn + 60_000))).toBe(true);
    expect(at('13:10')).toBe(true); // 7:10 AM, already the next observing night
    expect(at('06:00')).toBe(false);
    expect(at('23:30')).toBe(false); // dusk
    expect(isAfterDawn({ latitude: null, longitude: null }, new Date())).toBe(false);
  });

  it('finds the dawn that ends the night a frame belongs to, and none where it never gets dark', () => {
    const site = { latitude: 36.1, longitude: -97.9, timezone: 'America/Chicago' };
    const dawn = dawnOf(site, new Date('2026-12-22T06:00:00Z'));
    expect(dawn?.toISOString().slice(0, 13)).toBe('2026-12-22T12');
    // The same night, asked for after that dawn.
    expect(dawnOf(site, new Date('2026-12-22T12:55:00Z'))?.getTime()).toBe(dawn?.getTime());
    expect(dawnOf({ latitude: 60, longitude: 18, timezone: 'Europe/Stockholm' }, new Date('2026-06-21T22:00:00Z'))).toBeNull();
    expect(dawnOf({ latitude: null, longitude: null, timezone: null }, new Date())).toBeNull();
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
