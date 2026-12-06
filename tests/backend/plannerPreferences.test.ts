import { describe, it, expect } from 'vitest';
import { generateNightPlan, generateNightPlanDetailed, goalBonus, pickGoal, type AutoPlanParams, type PlanCandidate } from '../../server/lib/autoPlan';
import { altAz, crossesMeridian, hourAngle } from '../../server/lib/astroCalc';
import { DEFAULT_PLANNER_PREFERENCES, resolvePlannerPreferences, type PlannerPreferencesInput } from '../../server/lib/plannerPreferences';

/**
 * Settings → Planner (web only). Each preference is pinned by a scene where its default and another value pick
 * different targets, and every default must plan exactly as the planner did before preferences existed.
 */

function candidate(o: Partial<PlanCandidate> & { id: string; ra: number; dec: number }): PlanCandidate {
  return { name: o.id, type: 'Galaxy', magnitude: 8, majorAxisArcmin: 10, constellation: null, commonNames: [], isAlreadyImaged: false, ...o };
}

const LAT = 40;
const LON = -74;
const START = new Date('2026-01-19T02:00:00Z');
const END = new Date('2026-01-19T03:00:00Z');
const MID = new Date('2026-01-19T02:30:00Z');
/** RA (hours) on the meridian at mid-slot. */
const MERIDIAN_RA = (hourAngle(0, LON, MID) + 24) % 24;
/** On the meridian at mid-slot, at the altitude `90 - |LAT - dec|`. */
const onMeridian = (o: Partial<PlanCandidate> & { id: string; dec: number }) => candidate({ ra: MERIDIAN_RA, ...o });

const base = { observerLat: LAT, observerLon: LON, windowStart: START, windowEnd: END, slotMinutes: 60, maxObjects: 1, minAlt: 20, moonIllumination: 0, visibleSkyMap: null };
const pick = (targets: PlanCandidate[], preferences?: PlannerPreferencesInput, extra: Partial<AutoPlanParams> = {}) =>
  generateNightPlan({ ...base, targets, preferences, ...extra })[0]?.target.id;

describe('the defaults plan as before', () => {
  it('resolves an absent or empty field to the defaults', () => {
    expect(resolvePlannerPreferences(undefined)).toEqual(DEFAULT_PLANNER_PREFERENCES);
    expect(resolvePlannerPreferences({})).toEqual(DEFAULT_PLANNER_PREFERENCES);
  });

  it('gives the same night with no preferences and with every default spelled out', () => {
    const targets = [
      onMeridian({ id: 'named', dec: 20, commonNames: ['Famous'], frameFit: 'mosaic' }),
      onMeridian({ id: 'imaged', dec: 30, isAlreadyImaged: true, frameFit: 'fits' }),
      onMeridian({ id: 'plain', dec: 35, frameFit: 'tiny' }),
    ];
    const params = { ...base, targets, maxObjects: 3, slotMinutes: 20 };
    expect(generateNightPlanDetailed({ ...params, preferences: { ...DEFAULT_PLANNER_PREFERENCES } }))
      .toEqual(generateNightPlanDetailed(params));
  });
});

describe('well-known objects', () => {
  // The named object sits 17 degrees lower: the +30 bonus carries it, half of it does not.
  const named = onMeridian({ id: 'named', dec: 20, commonNames: ['Famous'] });
  const higher = onMeridian({ id: 'higher', dec: 37 });

  it('favors a named object by default', () => expect(pick([named, higher])).toBe('named'));
  it('lets altitude decide with no preference', () => expect(pick([named, higher], { wellKnown: 'none' })).toBe('higher'));
  it('favors it only a little with "some"', () => expect(pick([named, higher], { wellKnown: 'some' })).toBe('higher'));
});

describe('new objects or more data', () => {
  const imaged = onMeridian({ id: 'imaged', dec: 35, isAlreadyImaged: true });
  const fresh = onMeridian({ id: 'fresh', dec: 30 });

  it('lets altitude decide by default', () => expect(pick([imaged, fresh])).toBe('imaged'));
  it('leans toward an object not imaged yet', () => expect(pick([imaged, fresh], { imaged: 'new' })).toBe('fresh'));
  it('leans toward adding data to an imaged one', () => {
    const lowImaged = onMeridian({ id: 'imaged', dec: 30, isAlreadyImaged: true });
    const highFresh = onMeridian({ id: 'fresh', dec: 35 });
    expect(pick([lowImaged, highFresh])).toBe('fresh');
    expect(pick([lowImaged, highFresh], { imaged: 'more' })).toBe('imaged');
  });
});

describe('framing', () => {
  it('lets a mosaic stop losing ground', () => {
    // fits +10 at 75 degrees, mosaic -20 at 90.
    const fits = onMeridian({ id: 'fits', dec: 25, frameFit: 'fits' });
    const mosaic = onMeridian({ id: 'mosaic', dec: 40, frameFit: 'mosaic' });
    expect(pick([fits, mosaic])).toBe('fits');
    expect(pick([fits, mosaic], { framing: 'mosaics' })).toBe('mosaic');
  });

  it('weighs the fit twice as much when strict', () => {
    // fits +10 at 75 degrees, tight 0 at 90: altitude wins by default, the doubled fit when strict.
    const fits = onMeridian({ id: 'fits', dec: 25, frameFit: 'fits' });
    const tight = onMeridian({ id: 'tight', dec: 40, frameFit: 'tight' });
    expect(pick([fits, tight])).toBe('tight');
    expect(pick([fits, tight], { framing: 'strict' })).toBe('fits');
  });
});

describe('the Moon', () => {
  // 2025-06-21 12:00-13:00 UTC from New York, a 30 % Moon: RA 0h Dec +30 sits ~70 degrees high with the Moon at
  // "caution" for broadband; RA 23h Dec +30 sits ~57 degrees high, clear of it.
  const moon = {
    ...base, observerLat: 40.7128, observerLon: -74.006,
    windowStart: new Date('2025-06-21T12:00:00Z'), windowEnd: new Date('2025-06-21T13:00:00Z'), moonIllumination: 30,
  };
  const near = candidate({ id: 'near', ra: 0, dec: 30, type: 'Spiral Galaxy' });
  const clear = candidate({ id: 'clear', ra: 23, dec: 30, type: 'Spiral Galaxy' });
  const go = (preferences?: PlannerPreferencesInput) => generateNightPlan({ ...moon, targets: [near, clear], preferences })[0];

  it('scene check: the near one is at caution and higher', () => {
    expect(go({ moonTolerance: 'relaxed' })).toMatchObject({ target: { id: 'near' }, moonVerdict: 'caution' });
  });
  it('keeps the higher target under a nearby Moon by default', () => expect(go()?.target.id).toBe('near'));
  it('turns away from a nearby Moon when strict', () => expect(go({ moonTolerance: 'strict' })?.target.id).toBe('clear'));
  it('ignores a nearby Moon when relaxed, but never one that would wash a target out', () => {
    const washed = generateNightPlan({ ...moon, moonIllumination: 60, targets: [near], preferences: { moonTolerance: 'relaxed' } });
    expect(washed).toEqual([]);
  });
});

describe('avoid meridian flips', () => {
  it('knows when an object crosses the meridian during a block', () => {
    expect(crossesMeridian(MERIDIAN_RA, LON, START, END)).toBe(true);
    expect(crossesMeridian((MERIDIAN_RA - 1.1 + 24) % 24, LON, START, END)).toBe(false);
    expect(crossesMeridian((MERIDIAN_RA + 1.1) % 24, LON, START, END)).toBe(false);
  });

  it('leans away from a block that crosses it', () => {
    const crossing = onMeridian({ id: 'crossing', dec: 40 });
    const past = candidate({ id: 'past', ra: (MERIDIAN_RA - 1.1 + 24) % 24, dec: 40 });
    const altPast = altAz(past.ra, past.dec, LAT, LON, MID).alt;
    expect(90 - altPast).toBeLessThan(25); // the crossing one is higher, but by less than the penalty
    expect(pick([crossing, past])).toBe('crossing');
    expect(pick([crossing, past], { avoidMeridian: true })).toBe('past');
  });
});

describe('goal weight', () => {
  const nothingShot = [{ filter: 'Ha', goalSec: 3600, remainingSec: 3600 }];
  it('scales the goal bonus', () => {
    expect(goalBonus(nothingShot)).toBe(45);
    expect(goalBonus(nothingShot, resolvePlannerPreferences({ goalWeight: 'light' }))).toBe(22.5);
    expect(goalBonus(nothingShot, resolvePlannerPreferences({ goalWeight: 'strong' }))).toBe(67.5);
  });

  it('can let a famous object beat a project, or not', () => {
    // A project 5 degrees lower than a famous object: 45 beats 30 by default, 22.5 does not.
    const project = onMeridian({ id: 'project', dec: 30, goals: nothingShot });
    const famous = onMeridian({ id: 'famous', dec: 35, commonNames: ['Famous'] });
    expect(pick([project, famous], undefined, { favorGoals: true })).toBe('project');
    expect(pick([project, famous], { goalWeight: 'light' }, { favorGoals: true })).toBe('famous');
  });
});

describe('goals judged by signal-to-noise', () => {
  const snr = resolvePlannerPreferences({ goalsBy: 'snr' });
  const goals = [
    { filter: 'Ha', goalSec: 36000, remainingSec: 30000, snrHoursLeft: 8 },
    { filter: 'OIII', goalSec: 36000, remainingSec: 20000, snrHoursLeft: 2 },
  ];

  it('shoots the filter closest to a clean stack, and the one with most time left by time', () => {
    expect(pickGoal(goals, snr).filter).toBe('OIII');
    expect(pickGoal(goals).filter).toBe('Ha');
  });

  it('falls back to time where no filter has a figure', () => {
    const noFigures = goals.map(g => ({ ...g, snrHoursLeft: null }));
    expect(pickGoal(noFigures, snr).filter).toBe('Ha');
  });

  it('counts an object complete once every filter is clean, whatever time is left', () => {
    const clean = onMeridian({ id: 'clean', dec: 35, goals: goals.map(g => ({ ...g, snrHoursLeft: 0 })) });
    const byTime = generateNightPlanDetailed({ ...base, targets: [clean], favorGoals: true });
    const bySnr = generateNightPlanDetailed({ ...base, targets: [clean], favorGoals: true, preferences: { goalsBy: 'snr' } });
    expect(byTime.blocks.map(b => b.target.id)).toEqual(['clean']);
    expect(bySnr.blocks).toEqual([]);
    expect(bySnr.goalsComplete.map(t => t.id)).toEqual(['clean']);
  });

  it('grows the bonus as the nearest filter gets close', () => {
    expect(goalBonus([{ ...goals[1], snrHoursLeft: 10 }], snr)).toBe(32);
    expect(goalBonus([{ ...goals[1], snrHoursLeft: 0.5 }], snr)).toBeCloseTo(44.35, 2);
  });
});
