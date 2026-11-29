import { describe, expect, it, vi } from 'vitest';

vi.mock('../../server/lib/seestar/nowImaging.js', async importOriginal => ({
  ...(await importOriginal<typeof import('../../server/lib/seestar/nowImaging.js')>()),
  nearestObject: ({ raDeg }: { raDeg: number }) => (raDeg < 100 ? { id: 'a', label: 'M42' } : raDeg < 200 ? { id: 'b', label: 'M45' } : null),
}));

import { targetRuns } from '../../server/lib/seestar/scopeLogTargets.js';
import type { LogSample } from '../../server/lib/seestar/scopeLogStore.js';

const at = (minute: number) => new Date(Date.UTC(2026, 10, 9, 22, minute)).toISOString();
const sample = (minute: number, raHours: number | null, decDeg: number | null): LogSample => ({ at: at(minute), raHours, decDeg } as LogSample);

describe('targetRuns', () => {
  it('names each object the mount settled on and ignores the slew between them', () => {
    const samples = [
      sample(0, 5.0, -5), sample(1, 5.0001, -5), sample(2, 5.0002, -5), sample(3, 5.0, -5),
      sample(4, 8, 10), // passing through on the slew
      sample(5, 10.0, 20), sample(6, 10.0, 20), sample(7, 10.0001, 20),
    ];
    expect(targetRuns(samples)).toEqual([
      { from: at(0), to: at(3), label: 'M42' },
      { from: at(5), to: at(7), label: 'M45' },
    ]);
  });

  it('joins a return to the same object into one stretch', () => {
    const samples = [
      sample(0, 5, -5), sample(1, 5, -5), sample(2, 5, -5),
      sample(3, 5.2, -5), sample(4, 5.2, -5), sample(5, 5.2, -5), // moved 3 degrees, still inside M42's catalog field
    ];
    expect(targetRuns(samples)).toEqual([{ from: at(0), to: at(5), label: 'M42' }]);
  });

  it('gives nothing for readings with no pointing', () => {
    expect(targetRuns([sample(0, null, null), sample(1, null, null), sample(2, null, null)])).toEqual([]);
  });
});
