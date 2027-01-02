import { describe, expect, it } from 'vitest';
import { fitMonth, splitDay } from '../../src/lib/monthGridFit';
import { observationEntryLabel } from '../../src/lib/observationDisplay';

describe('fitMonth', () => {
  it('fits a five-week month on a laptop with one-line entries', () => {
    expect(fitMonth(530, 5)).toEqual({ height: 530, perDay: 2, compact: true });
  });
  it('keeps the time when two full entries fit', () => {
    expect(fitMonth(778, 5)).toMatchObject({ perDay: 2, compact: false });
  });
  it('stops shrinking at two entries a day, so the page scrolls instead', () => {
    expect(fitMonth(530, 6)).toEqual({ height: 576, perDay: 2, compact: true });
    expect(fitMonth(-100, 5).height).toBe(480);
  });
  it('allows for a larger text size', () => {
    expect(fitMonth(530, 5, 20)).toEqual({ height: 600, perDay: 2, compact: true });
  });
});

describe('splitDay', () => {
  it('shows nights before plans, and counts everything left out', () => {
    expect(splitDay(['a'], ['p', 'q'], 2)).toEqual({ observations: ['a'], plans: ['p'], hiddenObservations: [], hiddenPlans: ['q'] });
    expect(splitDay(['a', 'b', 'c'], ['p'], 2)).toEqual({ observations: ['a', 'b'], plans: [], hiddenObservations: ['c'], hiddenPlans: ['p'] });
  });
});

describe('observationEntryLabel', () => {
  it('leaves the folder ending out of a mosaic and says it is one', () => {
    expect(observationEntryLabel({ objectId: 'NGC1499_mosaic', objectName: 'California Nebula' })).toEqual({ name: 'NGC1499 - California Nebula', mosaic: true });
    expect(observationEntryLabel({ objectId: 'NGC1499_mosaic', objectName: 'NGC1499_mosaic' })).toEqual({ name: 'NGC1499', mosaic: true });
    expect(observationEntryLabel({ objectId: 'M42', objectName: 'Orion Nebula' })).toEqual({ name: 'M42 - Orion Nebula', mosaic: false });
  });
});
