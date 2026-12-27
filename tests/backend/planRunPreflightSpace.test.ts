import { describe, expect, it } from 'vitest';
import { evaluatePreflight, type PreflightEnvironment } from '../../server/lib/seestar/planRunPreflight';
import type { PlanRunBlock } from '../../server/lib/seestar/controlTypes';

const now = Date.parse('2026-11-16T03:00:00Z');
const env = (freeMb: number | null, mbPerMinute?: number): PreflightEnvironment => ({
  now, reachable: true, connected: true, parked: false, cameraConnected: true, solverReady: true, filterName: null,
  scopeStacking: false, site: null, cloudAvg: null, freeMb, mbPerMinute,
});
const block = { sessionId: 1, startMs: now, endMs: now + 3_600_000 } as unknown as PlanRunBlock;
const codes = (freeMb: number | null) => evaluatePreflight(env(freeMb), [block], { center: false });

describe('preflight storage check', () => {
  it('blocks the plan when the telescope has under 1 GB free', () => {
    const r = codes(200);
    expect(r.ok).toBe(false);
    expect(r.items.find(i => i.code === 'noSpace')?.level).toBe('block');
  });
  it('warns, without blocking, under 5 GB', () => {
    const r = codes(3000);
    expect(r.ok).toBe(true);
    expect(r.items.some(i => i.code === 'lowSpace')).toBe(true);
  });
  it('says nothing with room, or when free space is unknown', () => {
    for (const free of [72000, null]) expect(codes(free).items.some(i => i.code === 'noSpace' || i.code === 'lowSpace')).toBe(false);
  });
});

describe('preflight storage check against what the plan needs', () => {
  const run = (freeMb: number, mbPerMinute: number) => evaluatePreflight(env(freeMb, mbPerMinute), [block], { center: false });
  it('warns with the minutes when the room left will not hold the plan', () => {
    // 60 minutes planned at 100 MB/min needs 6 GB; 1 GB floor + 3 GB free leaves 30 minutes.
    const r = run(1024 + 3000, 100);
    const item = r.items.find(i => i.code === 'storageShort');
    expect(item?.level).toBe('warn');
    expect(item?.data).toMatchObject({ minutesLeft: 30, needMinutes: 60 });
    expect(r.ok).toBe(true);
    expect(r.items.some(i => i.code === 'lowSpace')).toBe(false);
  });
  it('says nothing when the room holds the plan, even under 5 GB, because it is judged by need', () => {
    expect(run(1024 + 7000, 100).items.some(i => i.code === 'storageShort' || i.code === 'lowSpace')).toBe(false);
  });
  it('still blocks under the floor', () => {
    expect(run(500, 100).items.find(i => i.code === 'noSpace')?.level).toBe('block');
  });
});

describe('preflight Moon check', () => {
  // The Moon was full on 2026-11-24. The target sits about 50 degrees from it, up in a Chicago evening.
  const at = Date.parse('2026-11-25T04:00:00Z');
  const run = (lightPollutionFilter: boolean) => evaluatePreflight(
    { ...env(72000), now: at, site: { latitude: 41.9, longitude: -87.6, minAlt: 0, timezone: 'America/Chicago' } },
    [{ sessionId: 1, objectId: 'x', objectName: 'x', raHours: 0.9, decDeg: 22, startMs: at, endMs: at + 600_000, filter: null, band: null, framingSetup: null, lightPollutionFilter }],
    { center: false },
  ).items.filter(i => i.code === 'blockMoon').length;
  it('judges by the filter the telescope will put in, not by whether one was picked', () => {
    expect(run(false)).toBe(1);
    expect(run(true)).toBe(0);
  });
});
