import { describe, it, expect } from 'vitest';
import { setQueue, setTitle } from '../../src/lib/frameReview/sets';
import type { FrameSetSummary } from '../../src/lib/api/frameAnalysis';

const t = (key: string, opts?: Record<string, unknown>) => (opts ? `${key.split('.').pop()} ${Object.values(opts).join(',')}` : key.split('.').pop()!);

const set = (over: Partial<FrameSetSummary> = {}): FrameSetSummary => ({
  key: 'l|10.0s|cam|600|6248x4176|gain:40', filter: 'L', exposure: '10.0s', gain: 40, camera: 'ZWO ASI2600MM Pro',
  width: 6248, height: 4176, panel: null, nights: ['2026-11-20', '2026-11-21'], frames: [], ...over,
});

describe('a set\'s title', () => {
  it('names filter, exposure and gain, as a stacking program groups them', () => {
    expect(setTitle(set(), t)).toBe('L · 10.0s · gain 40');
  });

  it('says when there is no filter, leaves out an unknown gain and adds a mosaic panel', () => {
    expect(setTitle(set({ filter: null, gain: null, panel: '1-2' }), t)).toBe('noFilter · 10.0s · panel 1-2');
  });
});

describe('a set\'s queue', () => {
  it('counts what is left to decide with the night list\'s rule: a finding with no decision', () => {
    const q = setQueue(set({
      frames: [
        { path: 'a', review: null, verdict: { grade: 'bad', flags: ['clouds'] } },
        { path: 'b', review: 'reject', verdict: { grade: 'bad', flags: ['clouds'] } },
        { path: 'c', review: null, verdict: { grade: 'good', flags: [] } },
      ],
    }));
    expect(q.toDecide).toBe(1);
    expect(q.badToDecide).toEqual(['a']);
    expect(q.complete).toBe(true);
  });
});
