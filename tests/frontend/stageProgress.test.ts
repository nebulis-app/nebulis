import { describe, expect, it } from 'vitest';
import { RUN_STEPS, currentRunStep, focuserFraction, nextFrame, separationDeg, slewProgress } from '../../src/lib/stageProgress';

describe('separationDeg', () => {
  it('is 0 for the same place and 180 for opposite points', () => {
    expect(separationDeg(5.5, -5.4, 5.5, -5.4)).toBeCloseTo(0, 8);
    expect(separationDeg(0, 0, 12, 0)).toBeCloseTo(180, 6);
  });
  it('is the declination difference along a meridian', () => {
    expect(separationDeg(3, 10, 3, 40)).toBeCloseTo(30, 6);
  });
  it('shrinks right ascension by cos(dec): one hour (15 degrees) at dec 60 is about 7.6 degrees', () => {
    expect(separationDeg(0, 60, 1, 60)).toBeCloseTo(7.48, 1);
  });
  it('is exact for the small angles at the end of a slew', () => {
    expect(separationDeg(5.5, 20, 5.5 + 0.1 / 15, 20)).toBeCloseTo(0.1 * Math.cos(20 * Math.PI / 180), 5);
  });
});

describe('slewProgress', () => {
  it('goes from 0 to 1 as the distance falls', () => {
    expect(slewProgress(40, 40)).toBe(0);
    expect(slewProgress(40, 10)).toBeCloseTo(0.75, 8);
    expect(slewProgress(40, 0)).toBe(1);
  });
  it('is done for a slew that began on top of the target, and never leaves 0 to 1', () => {
    expect(slewProgress(0, 0)).toBe(1);
    expect(slewProgress(10, 15)).toBe(0);
  });
});

describe('focuserFraction', () => {
  it('is the position along the travel', () => {
    expect(focuserFraction(976, 2600)).toBeCloseTo(0.3754, 3);
  });
  it('is null when the telescope did not say, and clamps', () => {
    expect(focuserFraction(null, 2600)).toBeNull();
    expect(focuserFraction(100, 0)).toBeNull();
    expect(focuserFraction(3000, 2600)).toBe(1);
  });
});

describe('nextFrame', () => {
  it('counts down the exposure from the last frame', () => {
    expect(nextFrame(7_000, 0, 10)).toEqual({ seconds: 3, progress: 0.7 });
    expect(nextFrame(0, 0, 10)).toEqual({ seconds: 10, progress: 0 });
  });
  it('starts over when a frame is overdue instead of going negative', () => {
    const r = nextFrame(25_000, 0, 10);
    expect(r?.seconds).toBe(5);
    expect(r?.progress).toBeCloseTo(0.5, 8);
  });
  it('is null without a frame time or an exposure', () => {
    expect(nextFrame(1000, null, 10)).toBeNull();
    expect(nextFrame(1000, 0, null)).toBeNull();
  });
});

describe('currentRunStep', () => {
  it('maps the telescope steps to the start steps, in order', () => {
    expect(RUN_STEPS).toEqual(['arm', 'goto', 'solve', 'focus', 'stack']);
    expect(currentRunStep({ stage: 'arm', stacking: false })).toBe('arm');
    expect(currentRunStep({ stage: 'slewing', stacking: false })).toBe('goto');
    expect(currentRunStep({ stage: 'solving', stacking: false })).toBe('solve');
    expect(currentRunStep({ stage: 'focusing', stacking: false })).toBe('focus');
  });
  it('is stack once stacking, and null when nothing is happening (and for dark frames)', () => {
    expect(currentRunStep({ stage: null, stacking: true })).toBe('stack');
    expect(currentRunStep({ stage: null, stacking: false })).toBeNull();
    expect(currentRunStep({ stage: 'darks', stacking: false })).toBeNull();
  });
});
