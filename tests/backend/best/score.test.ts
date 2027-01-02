import { afterAll, describe, it, expect, vi } from 'vitest';
import fs from 'fs';
import { reasonsFor } from '../../../server/lib/best/reasons.js';

const TEST_DATA_DIR = vi.hoisted(() => {
  const _fs = require('fs') as typeof import('fs');
  const root = `${process.cwd()}/.test-tmp`;
  _fs.mkdirSync(root, { recursive: true });
  const dir = _fs.mkdtempSync(`${root}/nebulis-best-score-`);
  process.env.DATA_DIR = dir;
  return dir;
});

import { getById, getPlannerCatalog, type DsoEntry } from '../../../server/lib/dsoCatalog';
import { neededHours } from '../../../server/lib/best/neededHours';
import { nebulaGrade } from '../../../server/lib/best/nebulaGrades';
import { fitPart } from '../../../server/lib/best/fit';
import { isNeverOffered, worthPart, worthTier } from '../../../server/lib/best/worth';
import { scoreTarget, type ScoreInput } from '../../../server/lib/best/score';
import { STEP_MS, type NightGrid } from '../../../server/lib/best/goodHours';
import { DEFAULT_BEST_SETTINGS } from '../../../server/lib/best/settings';
import { suggestIntegration } from '../../../src/lib/integrationSuggestion';

afterAll(() => fs.rmSync(TEST_DATA_DIR, { recursive: true, force: true }));

const S50_PRO = { widthDeg: 2.45, heightDeg: 1.38 };
const get = (id: string): DsoEntry => getById(id)!;

describe('hours needed', () => {
  const at8 = (id: string, narrowband: boolean, quality: 'quick' | 'clean' | 'deep' | 'showpiece' = 'clean') =>
    neededHours(get(id), { bortle: 8, narrowband, quality }).hours;

  it('gives the figures the owner approved for a city sky', () => {
    expect([at8('M42', true), at8('IC405', true), at8('SH2-232', true), at8('M81', false), at8('NGC1333', false)]).toEqual([4, 7.5, 15, 12, 24]);
  });

  it('scales with picture quality, between 1 and 40 hours', () => {
    expect([at8('IC405', true, 'quick'), at8('IC405', true, 'deep')]).toEqual([4, 15]);
    expect(at8('NGC1333', false, 'showpiece')).toBe(40);
    expect(neededHours(get('M45'), { bortle: 1, narrowband: false, quality: 'quick' }).hours).toBe(1);
  });

  it('takes an ungraded nebula with no magnitude as very faint, and says so', () => {
    const unknown = { ...get('IC405'), id: 'NOT-GRADED', magnitude: null };
    expect(neededHours(unknown, { bortle: 4, narrowband: true, quality: 'clean' })).toEqual({ hours: 14, brightnessKnown: false });
    expect(neededHours(get('M81'), { bortle: 4, narrowband: false, quality: 'clean' }).brightnessKnown).toBe(true);
  });

  it('matches the goal suggestion wherever no grade decides', () => {
    const differs = getPlannerCatalog().filter(e => {
      const nebula = /nebula|supernova/i.test(e.type);
      if (nebula && (nebulaGrade(e.id) !== null || e.magnitude === null)) return false;
      return [2, 4, 8].some(bortle => {
        const base = suggestIntegration({ objectType: e.type, magnitude: e.magnitude, majorAxisArcmin: e.majorAxisArcmin, minorAxisArcmin: e.minorAxisArcmin, bortle, rig: 'color', moon: 'dark', tier: 'standard' });
        return base.totalHours !== neededHours(e, { bortle, narrowband: base.basis.band === 'narrowband', quality: 'clean' }).hours;
      });
    });
    expect(differs.map(e => e.id)).toEqual([]);
  });
});

describe('fit and worth', () => {
  it('sorts objects into four steps', () => {
    expect(worthTier(get('M42'))).toBe('picked');
    expect(worthTier(get('C9'))).toMatch(/picked|listed/);
    expect(worthTier(get('M73'))).toBe('listed');
    expect(worthTier(get('SH2-101'))).toBe('named');
    expect(worthTier(get('SH2-232'))).toBe('other'); // its only other name is LBN805
  });

  it('surprise lifts named objects, never the nameless ones', () => {
    expect(worthPart('named', 'surprise')).toBeGreaterThan(worthPart('named', 'famous'));
    expect(worthPart('other', 'surprise')).toBe(worthPart('other', 'famous'));
  });

  it('judges size against the field', () => {
    const small = { widthDeg: 0.6, heightDeg: 0.4 };
    expect(fitPart(10, small, 'normal', 'X')).toBeGreaterThan(fitPart(10, S50_PRO, 'normal', 'X'));
    expect(fitPart(null, S50_PRO, 'normal', 'X')).toBeGreaterThan(fitPart(2, S50_PRO, 'normal', 'X'));
    expect(fitPart(null, S50_PRO, 'normal', 'X')).toBeLessThan(fitPart(60, S50_PRO, 'normal', 'X'));
    expect(fitPart(240, S50_PRO, 'mosaics', 'X')).toBe(1);
    expect(fitPart(200, S50_PRO, 'strict', 'X')).toBeLessThan(fitPart(200, S50_PRO, 'normal', 'X'));
  });

  it('marks a speck down, except the small objects worth shooting', () => {
    const eskimo = fitPart(0.86, S50_PRO, 'normal', 'NGC2392');
    expect(eskimo).toBe(0.2);
    for (const id of ['M57', 'M97', 'NGC6543']) {
      expect(getById(id)?.id).toBe(id);
      expect(fitPart(0.9, S50_PRO, 'normal', id)).toBe(0.4);
    }
    // Too large for the field is not a speck.
    expect(fitPart(2000, S50_PRO, 'normal', 'X')).toBe(0.4);
  });

  it('never offers a double star or a speck inside another galaxy', () => {
    expect(isNeverOffered(get('M40'))).toBe(true);
    expect(isNeverOffered(get('M31'))).toBe(false);
  });
});

describe('the score', () => {
  const start = Date.parse('2026-12-28T00:00:00Z');
  const grid: NightGrid = {
    lat: 40, lon: -90, bortle: 4,
    samples: Array.from({ length: 40 }, (_, k) => ({ t: start + k * STEP_MS, moonAlt: -10, moonAz: 0, illumination: 5 })),
  };
  const sky = (rates: number[]) => ({ rates: Float64Array.from(rates), goodHours: rates.reduce((a, r) => a + r, 0) / 4, darkHours: rates.reduce((a, r) => a + r, 0) / 4 });
  const flat = (rate: number, steps = 40) => sky(Array.from({ length: 40 }, (_, k) => (k < steps ? rate : 0)));
  const input = (over: Partial<ScoreInput> = {}): ScoreInput => ({
    entry: get('IC405'), sky: flat(0.5), grid, needed: { hours: 10, brightnessKnown: true }, have: { measured: 0, estimated: 0 },
    fit: 1, fov: S50_PRO, narrowband: true, tier: 'picked', yearBest: 5, moonless: true, settings: DEFAULT_BEST_SETTINGS,
    imaged: false, goal: null, telescopeId: 't', ...over,
  });
  const score = (over: Partial<ScoreInput> = {}) => scoreTarget(input(over))!;

  it('multiplies the four parts, each to its power', () => {
    const r = score({ fit: 0.7, tier: 'named' });
    expect(r.parts).toEqual({ comesOut: 0.5, tonight: 0.9, fit: 0.7, worth: 0.65 });
    expect(r.raw).toBeCloseTo(100 * 0.5 ** 0.2 * 0.9 ** 0.25 * 0.7 ** 0.15 * 0.65 ** 0.4, 8);
    expect(r.score).toBe(Math.round(r.raw));
  });

  it('counts sub-frames toward finished, and stacks only when asked', () => {
    const have = { measured: 0, estimated: 33 };
    expect(score({ have }).finished).toBe(false);
    expect(score({ have }).leftHours).toBe(10);
    expect(score({ have, settings: { ...DEFAULT_BEST_SETTINGS, countStacked: true } }).finished).toBe(true);
    expect(score({ have: { measured: 10, estimated: 0 } }).reasons[0]).toEqual({ key: 'finished' });
  });

  it('keeps a goal in clock hours', () => {
    const r = score({ sky: flat(0.5, 16), goal: { hours: 10, doneHours: 8 } });
    expect(r).toMatchObject({ leftHours: 2, leftBasis: 'clock', neededHours: 10, goodHours: 2 });
    expect(r.parts.comesOut).toBe(1);
    expect(r.reasons[0]).toEqual({ key: 'goalLeft', hours: 2, goal: 10 });
  });

  it('is neutral about the year until the best night is known', () => expect(score({ yearBest: null }).parts.tonight).toBe(0.9));

  it('leans the way the settings say', () => {
    const plain = score().raw;
    const lean = (l: 'new' | 'started', over: Partial<ScoreInput> = {}) => score({ settings: { ...DEFAULT_BEST_SETTINGS, lean: l }, ...over }).raw;
    expect(lean('new')).toBeCloseTo(plain * 1.15, 6);
    expect(lean('new', { imaged: true })).toBeCloseTo(plain, 6);
    expect(lean('started')).toBeCloseTo(plain, 6);
    expect(lean('started', { imaged: true })).toBeCloseTo(plain * 1.15, 6);
  });

  it('scores the same at any hour, and is best now only while there is time left', () => {
    const early = score({ now: new Date(start + 60_000) });
    const late = score({ now: new Date(start + 38 * STEP_MS) });
    expect(late.score).toBe(early.score);
    expect(early.nowScore).toBeCloseTo(early.raw, 0);
    expect(late.nowScore).toBeNull();
    expect(score({ now: new Date(start - STEP_MS) }).nowScore).toBeNull();
    const rising = sky(Array.from({ length: 40 }, (_, k) => (k < 20 ? 0 : 0.8)));
    expect(score({ sky: rising, now: new Date(start) }).nowScore).toBeNull();
  });

  it('offers nothing with no good hours or no dark', () => {
    expect(scoreTarget(input({ sky: flat(0) }))).toBeNull();
    expect(scoreTarget(input({ sky: { rates: new Float64Array(0), goodHours: 0, darkHours: 0 }, grid: { ...grid, samples: [] } }))).toBeNull();
    expect(scoreTarget(input({ entry: get('M40') }))).toBeNull();
  });

  it('never cuts "brightness unknown"', () => {
    const r = score({ needed: { hours: 14, brightnessKnown: false }, have: { measured: 3, estimated: 0 } });
    expect(r.reasons).toHaveLength(3);
    expect(r.reasons[0]!.key).toBe('goodHours');
    expect(r.reasons[2]).toEqual({ key: 'brightnessUnknown' });
  });

  it('gives the light the Moon costs', () => {
    const lit = { ...grid, samples: grid.samples.map(s => ({ ...s, moonAlt: 30, illumination: 90 })) };
    const r = score({ grid: lit, entry: get('M81'), narrowband: false, sky: { ...flat(0.5), darkHours: 10 } });
    expect(r.reasons).toContainEqual({ key: 'moonCosts', percent: 50 });
  });
});

describe('the words for the frame agree with the frame badge', () => {
  // The badge (classifyFit) calls an object tiny under 15% of the frame's short side, about 8% of the long side.
  const keys = (arcmin: number) => reasonsFor(
    { finished: true, parts: { tonight: 0 } } as never,
    { fov: { widthDeg: 1.28, heightDeg: 0.73 }, entry: { majorAxisArcmin: arcmin, type: 'Galaxy' }, sky: { goodHours: 1, darkHours: 1 }, grid: { samples: [] } } as never,
  ).map(r => r.key);
  it('does not call an object tiny that the badge says fits', () => {
    expect(keys(8.4)).toContain('fillsFrame');
    expect(keys(5)).toContain('tinyInFrame');
  });
});
