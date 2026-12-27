import { describe, expect, it } from 'vitest';
import { BEST_NOW_MIN_ALT, selectBestNow } from '../../src/lib/bestNow';
import type { PlannerTarget } from '../../src/lib/api/planner';

const NOW = Date.parse('2026-11-05T05:00:00Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function target(id: string, patch: Partial<PlannerTarget>): PlannerTarget {
  return {
    id, ngcName: id, name: id, type: 'Galaxy', typeCode: 'G', constellation: null, magnitude: 9, majorAxisArcmin: 5, ra: 1, dec: 30, commonNames: [],
    altNow: 50, azNow: 120, maxAlt: 70, maxAltTime: at(120), risesAt: null, setsAt: null, isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null,
    ...patch,
  };
}

describe('best right now', () => {
  it('offers only what is high enough now, in the Planner\'s order', () => {
    const rows = selectBestNow([
      target('LOW', { altNow: BEST_NOW_MIN_ALT - 1, tonightRank: 0.99 }),
      target('B', { tonightRank: 0.5 }),
      target('A', { tonightRank: 0.8 }),
      target('SET', { altNow: -10, tonightRank: 0.95 }),
    ], NOW);
    expect(rows.map(r => r.target.id)).toEqual(['A', 'B']);
  });

  it('falls back to the best-tonight score on a server without the shared rank, and breaks ties by altitude', () => {
    const rows = selectBestNow([
      target('X', { bestTonightScore: 0.4, altNow: 40 }),
      target('Y', { bestTonightScore: 0.4, altNow: 65 }),
      target('Z', { bestTonightScore: 0.7, altNow: 35 }),
    ], NOW);
    expect(rows.map(r => r.target.id)).toEqual(['Z', 'Y', 'X']);
  });

  it('says whether an object is still climbing, past its peak, or at it', () => {
    const rows = selectBestNow([
      target('UP', { tonightRank: 0.9, maxAltTime: at(180) }),
      target('DOWN', { tonightRank: 0.8, maxAltTime: at(-180) }),
      target('TOP', { tonightRank: 0.7, maxAltTime: at(10) }),
      target('UNKNOWN', { tonightRank: 0.6, maxAltTime: null }),
    ], NOW);
    expect(Object.fromEntries(rows.map(r => [r.target.id, r.phase]))).toEqual({ UP: 'rising', DOWN: 'setting', TOP: 'peaking', UNKNOWN: 'peaking' });
  });

  it('does not change the list it is given, and keeps at most the limit', () => {
    const input = Array.from({ length: 12 }, (_, i) => target(`T${i}`, { tonightRank: i / 20 }));
    const before = input.map(t => t.id);
    expect(selectBestNow(input, NOW, { limit: 5 })).toHaveLength(5);
    expect(input.map(t => t.id)).toEqual(before);
  });
});

describe('best right now: filters and wanted objects', () => {
  it('lists wishlist objects and ones with goal time left first, each group in the Planner order', () => {
    const rows = selectBestNow([
      target('PLAIN', { tonightRank: 0.9 }),
      target('WISH', { tonightRank: 0.3, isInWishlist: true }),
      target('GOAL', { tonightRank: 0.5 }),
    ], NOW, { hasGoalTimeLeft: t => t.id === 'GOAL' });
    expect(rows.map(r => r.target.id)).toEqual(['GOAL', 'WISH', 'PLAIN']);
  });

  it('filters by kind and can hide what is imaged', () => {
    const list = [
      target('G1', { type: 'Galaxy', tonightRank: 0.9, isAlreadyImaged: true }),
      target('N1', { type: 'Emission Nebula', tonightRank: 0.8 }),
      target('C1', { type: 'Globular Cluster', tonightRank: 0.7 }),
      target('G2', { type: 'Galaxy', tonightRank: 0.6 }),
    ];
    expect(selectBestNow(list, NOW, { kinds: ['galaxy'] }).map(r => r.target.id)).toEqual(['G1', 'G2']);
    expect(selectBestNow(list, NOW, { kinds: ['galaxy', 'cluster'], hideImaged: true }).map(r => r.target.id)).toEqual(['C1', 'G2']);
  });
});

describe('best right now: time left and urgency', () => {
  it('leaves out what drops below the minimum altitude within 45 minutes, and uses the site minimum', () => {
    const rows = selectBestNow([
      target('SHORT', { tonightRank: 0.9, setsAt: at(30) }),
      target('OK', { tonightRank: 0.5, setsAt: at(50) }),
      target('LOWSITE', { tonightRank: 0.4, altNow: 24 }),
    ], NOW, { minAlt: 20 });
    expect(rows.map(r => r.target.id)).toEqual(['OK', 'LOWSITE']);
    expect(selectBestNow([target('LOWSITE', { altNow: 24 })], NOW)).toEqual([]);
  });

  it('puts an object with hours left ahead of an equal one about to set', () => {
    const rows = selectBestNow([
      target('LEAVING', { tonightRank: 0.7, altNow: 50, setsAt: at(60) }),
      target('WAITS', { tonightRank: 0.7, altNow: 50, setsAt: at(600) }),
    ], NOW);
    expect(rows.map(r => r.target.id)).toEqual(['WAITS', 'LEAVING']);
  });

  it('puts a high cluster ahead of a better known galaxy that is low and falling', () => {
    const rows = selectBestNow([
      target('GALAXY', { tonightRank: 0.8, altNow: 32, setsAt: at(50), majorAxisArcmin: 20 }),
      target('CLUSTER', { type: 'Open Cluster', tonightRank: 0.65, altNow: 66, setsAt: at(400), majorAxisArcmin: 20 }),
    ], NOW);
    expect(rows.map(r => r.target.id)).toEqual(['CLUSTER', 'GALAXY']);
  });
});

describe('best right now: one row per object', () => {
  const rosette = { name: 'Rosette Nebula', type: 'Emission Nebula', dec: 5, majorAxisArcmin: 80 };
  it('lists the Rosette once, under its better ranked record', () => {
    const list = [
      target('NGC2238', { ...rosette, ra: 6.51, majorAxisArcmin: 60, tonightRank: 0.5 }),
      target('NGC2237', { ...rosette, ra: 6.54, tonightRank: 0.6 }),
    ];
    expect(selectBestNow(list, NOW).map(r => r.target.id)).toEqual(['NGC2237']);
    // Imaged under one record is imaged under the other.
    expect(selectBestNow([{ ...list[0], isAlreadyImaged: true }, list[1]], NOW, { hideImaged: true })).toEqual([]);
  });

  it('keeps two galaxies that share the name of their group', () => {
    const triplet = { name: 'Leo Triplet', majorAxisArcmin: 9 };
    expect(selectBestNow([target('M65', { ...triplet, ra: 11.315, dec: 13.09 }), target('M66', { ...triplet, ra: 11.337, dec: 12.99 })], NOW)).toHaveLength(2);
  });
});
