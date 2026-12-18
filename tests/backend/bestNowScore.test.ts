/**
 * "Best right now" is written twice, because the server and the browser cannot share a source file: the reference in
 * server/lib/bestNowScore.ts and the browser's copy in src/lib/bestNow.ts. This runs both on the same inputs and fails when
 * they disagree on a score, an eligibility call or the order. The Swift and Kotlin copies are pinned to the same numbers.
 */
import { describe, expect, it } from 'vitest';
import * as server from '../../server/lib/bestNowScore';
import * as web from '../../src/lib/bestNow';
import type { PlannerTarget } from '../../src/lib/api/planner';

const NOW = Date.parse('2026-11-05T05:00:00Z');
const at = (minutes: number) => new Date(NOW + minutes * 60_000).toISOString();

function rng(seed: number) {
  return () => {
    seed = (seed + 0x6d2b79f5) | 0;
    let x = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  };
}

function target(id: string, patch: Partial<PlannerTarget>): PlannerTarget {
  return {
    id, ngcName: id, name: id, type: 'Galaxy', typeCode: 'G', constellation: null, magnitude: 9, majorAxisArcmin: 5, ra: 1, dec: 30, commonNames: [],
    altNow: 50, azNow: 120, maxAlt: 70, maxAltTime: at(120), risesAt: null, setsAt: null, isInWishlist: false, isAlreadyImaged: false, libraryObjectId: null,
    ...patch,
  };
}

describe('best right now: server reference and browser copy agree', () => {
  it('share every constant', () => {
    expect(web.BEST_NOW_MIN_LEFT_MIN).toBe(server.BEST_NOW_MIN_LEFT_MIN);
    expect(web.BEST_NOW_URGENT_WITHIN_MIN).toBe(server.BEST_NOW_URGENT_WITHIN_MIN);
    expect(web.BEST_NOW_RANK_WEIGHT).toBe(server.BEST_NOW_RANK_WEIGHT);
    expect(web.BEST_NOW_ALTITUDE_WEIGHT).toBe(server.BEST_NOW_ALTITUDE_WEIGHT);
    expect(web.BEST_NOW_URGENCY_WEIGHT).toBe(server.BEST_NOW_URGENCY_WEIGHT);
    expect(server.BEST_NOW_RANK_WEIGHT + server.BEST_NOW_ALTITUDE_WEIGHT + server.BEST_NOW_URGENCY_WEIGHT).toBeCloseTo(1, 10);
    expect(web.BEST_NOW_FIT_FLOOR).toBe(server.BEST_NOW_FIT_FLOOR);
    expect(web.BEST_NOW_DEFAULT_FOV_ARCMIN).toBe(server.BEST_NOW_DEFAULT_FOV_ARCMIN);
    expect(web.BEST_NOW_FIT_MIN_RATIO).toBe(server.BEST_NOW_FIT_MIN_RATIO);
    expect(web.BEST_NOW_FIT_FULL_RATIO).toBe(server.BEST_NOW_FIT_FULL_RATIO);
    expect(web.BEST_NOW_FIT_MOSAIC_RATIO).toBe(server.BEST_NOW_FIT_MOSAIC_RATIO);
    expect(web.BEST_NOW_FIT_UNKNOWN).toBe(server.BEST_NOW_FIT_UNKNOWN);
  });

  it('give the same size fit on every size and field', () => {
    for (const fov of [76.8, 147, 239]) {
      for (const size of [null, undefined, 0, 0.5, 1, 2.3, 3.4, 5.6, 6.9, 11, 21.6, 60, 90, 178, 400]) {
        expect(web.sizeFit(size, fov)).toBeCloseTo(server.sizeFit(size, fov), 12);
      }
    }
  });

  it('puts what fills the field ahead of what is far too small for it, all else equal', () => {
    const common = { altNow: 70, setsAt: null, tonightRank: 0.6 } as const;
    const m82 = target('M82', { ...common, majorAxisArcmin: 11 });
    const tiny = target('NGC2388E', { ...common, majorAxisArcmin: 1, altNow: 88 });
    const small = target('NGC2424', { ...common, majorAxisArcmin: 3.4 });
    const order = web.selectBestNow([tiny, small, m82], NOW, { minAlt: 30 }).map(r => r.target.id);
    expect(order).toEqual(['M82', 'NGC2424', 'NGC2388E']);
    expect(web.sizeFit(11)).toBe(1);
    expect(web.sizeFit(1)).toBe(0);
    // A wider field makes the same object a smaller share of it.
    expect(web.sizeFit(11, 147)).toBeLessThan(web.sizeFit(11, 76.8));
    // Past one field long it needs a mosaic and loses; with no size it is neither rewarded nor sunk.
    expect(web.sizeFit(178)).toBeLessThan(1);
    expect(web.sizeFit(null)).toBe(web.BEST_NOW_FIT_UNKNOWN);
  });

  it('give the same score and the same eligibility on 500 random objects', () => {
    const r = rng(20261112);
    const list: PlannerTarget[] = [];
    for (let i = 0; i < 500; i++) {
      list.push(target(`T${i}`, {
        altNow: Math.round((r() * 100 - 5) * 10) / 10,
        setsAt: r() < 0.2 ? null : at(Math.round(r() * 900 - 60)),
        tonightRank: r() < 0.8 ? r() : undefined,
        bestTonightScore: r(),
        isInWishlist: r() < 0.2,
      }));
    }
    for (const t of list) {
      expect(web.bestNowScore(t, NOW)).toBeCloseTo(server.bestNowScore(t, NOW), 12);
      expect(web.selectBestNow([t], NOW, { minAlt: 30 }).length === 1).toBe(server.isBestNowEligible(t, NOW, 30));
    }
  });

  it('does not treat the end of the dark window as the object setting', () => {
    const darkEnd = at(14);
    const t = target('N1', { type: 'Emission Nebula', altNow: 50, setsAt: darkEnd, tonightRank: 0.5 });
    expect(web.selectBestNow([t], NOW, { minAlt: 20 })).toHaveLength(0);
    expect(web.selectBestNow([t], NOW, { minAlt: 20, darkEnd })).toHaveLength(1);
    expect(server.isBestNowEligible(t, NOW, 20, darkEnd)).toBe(true);
    expect(web.bestNowScore(t, NOW, darkEnd)).toBeCloseTo(server.bestNowScore(t, NOW, darkEnd), 12);
    // An object that really sets soon is still left out.
    const sets = target('N2', { type: 'Emission Nebula', altNow: 50, setsAt: at(20) });
    expect(web.selectBestNow([sets], NOW, { minAlt: 20, darkEnd })).toHaveLength(0);
  });

  it('says an object is still up when the dark ends, not that it sets then', () => {
    const darkEnd = at(90);
    const phase = (patch: Partial<PlannerTarget>, end: string | null = darkEnd) =>
      web.selectBestNow([target('A', patch)], NOW, { darkEnd: end })[0]?.phase;
    // Past its peak and still above the limit when the dark ends: the planner reports that moment as `setsAt`.
    expect(phase({ maxAltTime: at(-60), setsAt: darkEnd })).toBe('upAtDawn');
    expect(phase({ maxAltTime: at(-60), setsAt: at(80) })).toBe('setting');
    // A "peak" in the last 5 minute step is only where the planner stopped looking.
    expect(phase({ maxAltTime: at(88), setsAt: darkEnd })).toBe('climbingAtDawn');
    expect(phase({ maxAltTime: at(40), setsAt: darkEnd })).toBe('rising');
    expect(phase({ maxAltTime: at(-60), setsAt: darkEnd }, null)).toBe('setting');
  });

  it('give the same order', () => {
    const r = rng(7);
    const list = Array.from({ length: 60 }, (_, i) => target(`T${i}`, {
      altNow: 30 + r() * 55, setsAt: at(50 + Math.round(r() * 700)), tonightRank: r(), isInWishlist: r() < 0.2,
    }));
    const expected = list
      .map(t => ({ id: t.id, wanted: t.isInWishlist, score: server.bestNowScore(t, NOW) }))
      .sort(server.compareBestNow)
      .slice(0, 8)
      .map(x => x.id);
    expect(web.selectBestNow(list, NOW).map(row => row.target.id)).toEqual(expected);
  });
});
