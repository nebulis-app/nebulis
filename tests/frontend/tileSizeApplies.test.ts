import { describe, it, expect } from 'vitest';
import { groupUsesTileSize } from '../../src/components/objectMedia/nightLayout';
import type { MediaGroup, MediaItem } from '../../src/lib/api/library';

const group = (date: string | null = '2026-11-10'): MediaGroup => ({ key: date ?? 'none', date } as MediaGroup);
const item = (over: Partial<MediaItem>): MediaItem => ({ kind: 'telescope', isFits: false, ...over } as MediaItem);
const picture = item({ kind: 'telescope' });
const fits = item({ kind: 'telescope', isFits: true });
const sub = item({ kind: 'sub' });
const processed = item({ kind: 'processed' });

describe('groupUsesTileSize: when the View menu tile slider changes anything', () => {
  it('is false for a one-row night, whose thumbnail is fixed', () => {
    expect(groupUsesTileSize([picture], group(), 'all', 'night', true)).toBe(false);
    expect(groupUsesTileSize([picture, processed, fits], group(), 'all', 'night', true)).toBe(false);
  });

  it('is true for a night with more than two pictures, which draws a grid', () => {
    expect(groupUsesTileSize([picture, picture, picture], group(), 'all', 'night', true)).toBe(true);
  });

  it('is true for a night with a picture and sub-frames (the picture grid uses the size)', () => {
    expect(groupUsesTileSize([picture, sub], group(), 'all', 'night', true)).toBe(true);
  });

  it('is false on the All tab for sub-frames and FITS files alone, which have a fixed size', () => {
    expect(groupUsesTileSize([sub, sub], group(), 'all', 'night', true)).toBe(false);
    expect(groupUsesTileSize([fits], group(), 'all', 'night', true)).toBe(false);
  });

  it('is true for any other grouping, which has no one-row layout', () => {
    for (const by of ['observation', 'telescope', 'filter', 'type', 'none'] as const) {
      expect(groupUsesTileSize([picture], group(null), 'all', by, true)).toBe(true);
    }
  });

  it('is true for sub-frames outside the All tab, except a dated night on the Sub-frames tab, which is a review list', () => {
    expect(groupUsesTileSize([sub], group(null), 'sub', 'none', true)).toBe(true);
    expect(groupUsesTileSize([sub], group('2026-11-10'), 'sub', 'night', true)).toBe(false);
  });
});
