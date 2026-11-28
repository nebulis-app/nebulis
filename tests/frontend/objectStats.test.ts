import { describe, it, expect } from 'vitest';
import { summarizeObject } from '../../src/components/objectDetail/objectStats';
import type { Session } from '../../src/types';

const session = (date: string, framesStacked: number, integrationSec: number) =>
  ({ date, framesStacked, integrationSec, subFrameCount: 0, processedCount: 0, stackedCount: 1 }) as Session;

describe('summarizeObject', () => {
  it('adds a variant shot on the same night as the base, counting the night once', () => {
    const totals = summarizeObject([session('2026-09-17', 100, 3000), session('2026-09-17', 40, 400)], undefined);
    expect(totals).toMatchObject({ nights: 1, framesStacked: 140, integrationSec: 3400 });
  });

  it('does not count a night that has no picture', () => {
    const totals = summarizeObject([
      session('2026-09-17', 100, 3000),
      { ...session('2026-09-18', 40, 400), hasPicture: false },
    ], undefined);
    expect(totals).toMatchObject({ nights: 1, observations: 1, framesStacked: 100, integrationSec: 3000, lastNight: '2026-09-17' });
  });
});
