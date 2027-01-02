import { describe, expect, it } from 'vitest';
import { mergeReports } from '../../src/lib/frameReview/useFrameReports';
import type { FrameAnalysisReport } from '../../src/lib/api/frameAnalysis';

const report = (date: string, over: Partial<FrameAnalysisReport> = {}): FrameAnalysisReport => ({
  objectId: 'M42', date, frames: [{ path: `${date}/a.fit` } as FrameAnalysisReport['frames'][number]],
  reference: { stars: 240, fwhm: 3, elongation: 1.1, noise: 12, background: 900, weak: false },
  measured: 1, total: 1, pending: 0, failures: {}, ...over,
});

describe('mergeReports', () => {
  it('hands one night back as it came', () => {
    const one = report('2026-11-21');
    expect(mergeReports([one])).toBe(one);
    expect(mergeReports([])).toBeUndefined();
  });

  it('sums several nights and drops what belongs to one night', () => {
    const merged = mergeReports([
      report('2026-11-21', { total: 3, pending: 2, failures: { x: 'bad file' } }),
      report('2026-11-23', { graded: false, failures: { y: 'gone' } }),
    ])!;
    expect(merged.frames.map(f => f.path)).toEqual(['2026-11-21/a.fit', '2026-11-23/a.fit']);
    expect(merged).toMatchObject({ measured: 2, total: 4, pending: 2, graded: true, reference: null, failures: { x: 'bad file', y: 'gone' } });
  });
});
