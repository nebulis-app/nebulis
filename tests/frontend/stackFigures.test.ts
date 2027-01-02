// While a run goes, its card shows that run's frames. The share's total covers every frame of the target tonight, earlier runs too.
import { describe, it, expect } from 'vitest';
import { stackFigures } from '../../src/lib/stackFigures';

const session = { frames: 80, integrationS: 800 };

describe('stackFigures', () => {
  it('uses the telescope\'s stack count', () => {
    expect(stackFigures({ running: true, stacked: 2, exposureS: 10, session })).toEqual({ frames: 2, integrationS: 20 });
  });
  it('shows nothing for a run with no count yet, not the night\'s total', () => {
    expect(stackFigures({ running: true, stacked: null, exposureS: 10, session })).toEqual({ frames: null, integrationS: null });
  });
  it('uses the share for imaging this server is not running', () => {
    expect(stackFigures({ running: false, stacked: null, exposureS: 10, session })).toEqual({ frames: 80, integrationS: 800 });
  });
  it('has nothing to say with neither', () => {
    expect(stackFigures({ running: false, stacked: null, exposureS: null, session: null })).toEqual({ frames: null, integrationS: null });
  });
});
