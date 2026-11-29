/**
 * "Optimize plan": the blocks on a night are reordered and re-timed into one
 * back-to-back run through the best hours.
 *
 * These tests pin the two promises the button makes — the same blocks, the
 * same lengths, no gaps — and the ordering that altitude drives, without
 * reaching into the scorer's exact constants.
 */
import { describe, it, expect } from 'vitest';
import { arrangeNight, type ArrangeNightBlock } from '../../src/lib/arrangeNight';
import { altAz } from '../../src/lib/altaz';

const LAT = 40;
const LON = -105;
const WINDOW_START = new Date('2026-01-15T02:00:00Z');
const WINDOW_END = new Date('2026-01-15T12:00:00Z');

function block(
  id: number,
  ra: number,
  dec: number,
  durationMinutes: number,
  currentStartMs: number,
): ArrangeNightBlock {
  return { id, ra, dec, durationMinutes, currentStartMs };
}

function meanAlt(block: ArrangeNightBlock, start: Date, end: Date): number {
  const samples = 7;
  let sum = 0;
  for (let i = 0; i < samples; i++) {
    const t = new Date(start.getTime() + ((end.getTime() - start.getTime()) * i) / (samples - 1));
    sum += altAz(block.ra, block.dec, LAT, LON, t).alt;
  }
  return sum / samples;
}

describe('arrangeNight', () => {
  it('packs the blocks back-to-back with no gaps', () => {
    const blocks = [
      block(1, 0, 20, 90, Date.parse('2026-01-15T03:00:00Z')),
      block(2, 3, 40, 60, Date.parse('2026-01-15T06:30:00Z')),
      block(3, 6.5, 20, 45, Date.parse('2026-01-15T09:15:00Z')),
    ];
    const result = arrangeNight({ blocks, lat: LAT, lon: LON, windowStart: WINDOW_START, windowEnd: WINDOW_END });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    expect(result.blocks).toHaveLength(blocks.length);
    for (let i = 0; i < result.blocks.length; i++) {
      const arranged = result.blocks[i];
      const source = blocks.find(b => b.id === arranged.id);
      expect(source).toBeDefined();
      if (!source) continue;
      const minutes = (arranged.end.getTime() - arranged.start.getTime()) / 60_000;
      expect(minutes).toBe(source.durationMinutes);
      expect(arranged.start.getTime()).toBeGreaterThanOrEqual(WINDOW_START.getTime());
      expect(arranged.end.getTime()).toBeLessThanOrEqual(WINDOW_END.getTime());
      if (i > 0) expect(arranged.start.getTime()).toBe(result.blocks[i - 1].end.getTime());
    }
  });

  it('runs the early transiting target before the late one', () => {
    const early = block(1, 0, 20, 60, Date.parse('2026-01-15T08:00:00Z'));
    const late = block(2, 6.5, 20, 60, Date.parse('2026-01-15T03:00:00Z'));

    const result = arrangeNight({
      blocks: [early, late],
      lat: LAT,
      lon: LON,
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      minAlt: 20,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const earlySlot = result.blocks.find(b => b.id === early.id);
    const lateSlot = result.blocks.find(b => b.id === late.id);
    expect(earlySlot).toBeDefined();
    expect(lateSlot).toBeDefined();
    if (!earlySlot || !lateSlot) return;
    expect(earlySlot.end.getTime()).toBeLessThanOrEqual(lateSlot.start.getTime());
  });

  it('improves a single block sitting low in the sky', () => {
    const target = block(1, 6.5, 20, 90, WINDOW_START.getTime());
    const result = arrangeNight({
      blocks: [target],
      lat: LAT,
      lon: LON,
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      minAlt: 20,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;

    const placed = result.blocks[0];
    const before = meanAlt(target, new Date(target.currentStartMs), new Date(target.currentStartMs + 90 * 60_000));
    const after = meanAlt(target, placed.start, placed.end);
    expect(after).toBeGreaterThan(before);
  });

  it('keeps the pack out of the cloudy part of the night when it can', () => {
    const target = block(1, 3, 80, 60, WINDOW_START.getTime());
    const forecast = Array.from({ length: 10 }, (_, i) => ({
      time: new Date(WINDOW_START.getTime() + i * 3_600_000).toISOString(),
      // First half of the night overcast, second half clear.
      cloudCover: i < 5 ? 100 : 0,
    }));

    const result = arrangeNight({
      blocks: [target],
      lat: LAT,
      lon: LON,
      windowStart: WINDOW_START,
      windowEnd: WINDOW_END,
      forecast,
      minAlt: 15,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.blocks[0].start.getTime()).toBeGreaterThanOrEqual(WINDOW_START.getTime() + 5 * 3_600_000);
  });

  it('refuses a run longer than the night', () => {
    const blocks = [
      block(1, 0, 0, 360, WINDOW_START.getTime()),
      block(2, 1, 0, 360, WINDOW_START.getTime() + 360 * 60_000),
    ];
    const result = arrangeNight({ blocks, lat: LAT, lon: LON, windowStart: WINDOW_START, windowEnd: WINDOW_END });
    expect(result).toEqual({ ok: false, reason: 'too-long' });
  });

  it('reports no blocks and no window', () => {
    expect(arrangeNight({ blocks: [], lat: LAT, lon: LON, windowStart: WINDOW_START, windowEnd: WINDOW_END }))
      .toEqual({ ok: false, reason: 'no-blocks' });
    expect(
      arrangeNight({
        blocks: [block(1, 0, 0, 30, WINDOW_START.getTime())],
        lat: LAT,
        lon: LON,
        windowStart: WINDOW_END,
        windowEnd: WINDOW_END,
      }),
    ).toEqual({ ok: false, reason: 'no-window' });
  });
});
