import { describe, it, expect } from 'vitest';
import { buildObjectMetrics, summarizeObject } from '../../src/components/objectDetail/objectStats';
import type { Session } from '../../src/types';

const session = (date: string, framesStacked: number, integrationSec: number) =>
  ({ date, framesStacked, integrationSec, subFrameCount: 0, processedCount: 0, stackedCount: 1 }) as Session;

describe('summarizeObject', () => {
  it('adds a variant shot on the same night as the base, counting the night once', () => {
    const totals = summarizeObject([session('2026-09-17', 100, 3000), session('2026-09-17', 40, 400)]);
    expect(totals).toMatchObject({ nights: 1, framesStacked: 140, integrationSec: 3400 });
  });

  it('does not count a night that has no picture', () => {
    const totals = summarizeObject([
      session('2026-09-17', 100, 3000),
      { ...session('2026-09-18', 40, 400), hasPicture: false },
    ]);
    expect(totals).toMatchObject({ nights: 1, observations: 1, framesStacked: 100, integrationSec: 3000, lastNight: '2026-09-17', withoutPicture: 1 });
  });
});

describe('buildObjectMetrics', () => {
  it('names the nights left out for having no picture', () => {
    const totals = summarizeObject([session('2026-09-17', 100, 3000), { ...session('2026-09-18', 40, 400), hasPicture: false }]);
    const nights = buildObjectMetrics(totals, (key, opts) => `${key}:${String(opts?.count)}`).find(m => m.key === 'nights');
    expect(nights).toMatchObject({ value: '1', showHint: true, hint: 'objectDetail.captureStats.withoutPictureHint:1' });
  });

  const processedOf = (processed: number | null) =>
    buildObjectMetrics({ ...summarizeObject([session('2026-09-17', 100, 3000)]), processed }, key => key)
      .find(m => m.key === 'processed')?.value;

  it('shows the processed count it is given, zero included, and leaves it out while unknown', () => {
    expect(processedOf(1)).toBe('1');
    expect(processedOf(0)).toBe('0');
    expect(processedOf(null)).toBeUndefined();
  });
});
