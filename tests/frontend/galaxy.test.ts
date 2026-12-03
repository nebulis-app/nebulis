import { describe, it, expect } from 'vitest';
import {
  SUN_POINT, SUN_TO_CENTER_LY, arrowFor, edgeChips, fitObjects, formatDistance, galacticOf, mapPointOf, ringSteps,
  stackDots, stripPosition, toScreen,
} from '../../src/lib/galaxy';

const UNITS = { ly: 'ly', kly: 'kly', Mly: 'Mly', Gly: 'Gly' };
const fmt = (n: number, o?: Intl.NumberFormatOptions) => new Intl.NumberFormat('en-US', o).format(n);

describe('galactic coordinates', () => {
  it('puts Sgr A* at longitude 0, latitude 0, and so at the centre of the map', () => {
    // Sgr A*: RA 17h45m40.04s, Dec -29°00'28.2"
    const ra = 17 + 45 / 60 + 40.04 / 3600;
    const dec = -(29 + 0 / 60 + 28.2 / 3600);
    const { l, b } = galacticOf(ra, dec);
    expect(Math.min(l, 360 - l)).toBeLessThan(0.1);
    expect(Math.abs(b)).toBeLessThan(0.1);
    const p = mapPointOf(ra, dec, SUN_TO_CENTER_LY);
    expect(Math.hypot(p.x, p.y)).toBeLessThan(60);
  });

  it('sends the anticentre away from the centre and longitude 90° to the left', () => {
    // M1, the Crab, l ≈ 184.6°: beyond the Sun, away from the centre.
    const crab = mapPointOf(5 + 34.5 / 60, 22.0145, 6_500);
    expect(crab.y).toBeLessThan(SUN_POINT.y - 6_000);
    // Deneb's direction, l ≈ 84°: to the left of the Sun.
    const cyg = mapPointOf(20 + 41.4 / 60, 45.28, 2_600);
    expect(cyg.x).toBeLessThan(-2_000);
  });
});

describe('formatDistance', () => {
  it('reads like a label', () => {
    expect(formatDistance(444, UNITS, fmt)).toBe('444 ly');
    expect(formatDistance(7_500, UNITS, fmt)).toBe('7,500 ly');
    expect(formatDistance(22_200, UNITS, fmt)).toBe('22.2 kly');
    expect(formatDistance(2_490_000, UNITS, fmt)).toBe('2.49 Mly');
    expect(formatDistance(392_000_000, UNITS, fmt)).toBe('392 Mly');
    expect(formatDistance(1e9, UNITS, fmt)).toBe('1 Gly');
  });
});

describe('the distance strip', () => {
  it('is logarithmic from 10 ly to 3 Gly', () => {
    expect(stripPosition(10)).toBe(0);
    expect(stripPosition(1)).toBe(0);
    expect(stripPosition(3e9)).toBeCloseTo(1, 6);
    expect(stripPosition(1e5) - stripPosition(1e4)).toBeCloseTo(stripPosition(1e4) - stripPosition(1e3), 6);
  });

  it('stacks dots that would overlap', () => {
    const out = stackDots([{ item: 'a', ly: 1000 }, { item: 'b', ly: 1010 }, { item: 'c', ly: 1e8 }], 600);
    const row = (k: string) => out.find(d => d.item === k)?.row;
    expect([row('a'), row('b'), row('c')]).toEqual([0, 1, 0]);
  });
});

describe('edge chips', () => {
  const view = { cx: 0, cy: 0, scale: 0.01, w: 800, h: 600 };
  it('leaves what is on screen alone and points at the rest, merging near ones', () => {
    const chips = edgeChips(view, [
      { item: 'in', at: { x: 1_000, y: 1_000 } },
      { item: 'far', at: { x: 0, y: -1e7 } },
      { item: 'farther', at: { x: 1e5, y: -2e7 } },
      { item: 'left', at: { x: -1e7, y: 0 } },
    ]);
    expect(chips).toHaveLength(2);
    const down = chips.find(c => c.items.includes('far'));
    expect(down?.items).toEqual(['far', 'farther']);
    expect(arrowFor(down!.angle)).toBe('↓');
    expect(arrowFor(chips.find(c => c.items.includes('left'))!.angle)).toBe('←');
    expect(toScreen(view, { x: 0, y: 0 })).toEqual({ x: 400, y: 300 });
  });
});

describe('views', () => {
  it('rings in round steps, three or four in view', () => {
    expect(ringSteps(60_000)).toEqual([10_000, 20_000, 30_000, 40_000]);
    expect(ringSteps(3_000)).toEqual([500, 1_000, 1_500, 2_000]);
  });

  it('fits a group of objects, never closer than a quarter of their distance', () => {
    const f = fitObjects([{ at: { x: 0, y: 1e6 }, distanceLy: 1e6 }, { at: { x: 2e5, y: 1.2e6 }, distanceLy: 1.2e6 }], 1);
    expect(f.cx).toBeCloseTo(1e5);
    expect(f.cy).toBeCloseTo(1.1e6);
    expect(f.widthLy).toBeCloseTo(4e5);
  });
});
