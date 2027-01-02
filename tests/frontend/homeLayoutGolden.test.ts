import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import {
  fitIntoGap, packLayout, sanitizeHomeLayout, snapSize,
  type PlacedHomeWidget,
} from '../../src/components/home/homeLayout';

/** The Mac Home board's layout rules are a port of these; the fixture keeps the two in step. */
const golden = JSON.parse(readFileSync('tests/fixtures/home-layout/layout.golden.json', 'utf8'));

describe('Home layout golden', () => {
  it('matches packLayout at both breakpoints', () => {
    for (const c of golden.packCases) {
      expect(packLayout(c.layout, c.breakpoint), c.name).toEqual(c.cells);
    }
  });

  it('matches fitIntoGap', () => {
    for (const c of golden.fitCases) {
      expect(fitIntoGap(c.order, c.type, c.fullSize, c.cell, c.breakpoint), c.name).toEqual(c.expected);
    }
  });

  it('matches snapSize', () => {
    for (const c of golden.snapCases) {
      expect(snapSize(c.sizes, c.from, c.dw, c.dh, c.axis, c.breakpoint), c.name).toEqual(c.expected);
    }
  });

  it('matches sanitizeHomeLayout', () => {
    for (const c of golden.sanitizeCases) {
      expect(sanitizeHomeLayout(c.input), c.name).toEqual(c.expected);
    }
  });

  it('has every case the generator writes', () => {
    expect(golden.packCases.length).toBeGreaterThan(5);
    expect(golden.fitCases.some((c: { expected: PlacedHomeWidget[] | null }) => c.expected === null)).toBe(true);
    expect(golden.fitCases.some((c: { expected: PlacedHomeWidget[] | null }) => c.expected !== null)).toBe(true);
    expect(golden.snapCases.length).toBeGreaterThan(30);
    expect(golden.sanitizeCases.length).toBeGreaterThan(3);
  });
});
