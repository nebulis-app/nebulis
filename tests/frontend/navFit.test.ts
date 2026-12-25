import { describe, expect, it } from 'vitest';
import { fitNav } from '../../src/lib/navFit';

const full = { tabs: [100, 100, 100, 100], more: 80, gap: 4 };
const compact = { tabs: [70, 70, 70, 70], more: 60, gap: 2 };

describe('fitNav', () => {
  it('shrinks the labels before it moves any tab under More', () => {
    expect(fitNav(full, compact, 436)).toEqual({ compact: false, shown: 4 });
    expect(fitNav(full, compact, 435)).toEqual({ compact: true, shown: 4 });
    expect(fitNav(full, compact, 286)).toEqual({ compact: true, shown: 4 });
  });

  it('keeps as many tabs as fit beside More', () => {
    // Three tabs and More need 276 with their gaps, two need 204.
    expect(fitNav(full, compact, 285)).toEqual({ compact: true, shown: 3 });
    expect(fitNav(full, compact, 275)).toEqual({ compact: true, shown: 2 });
    expect(fitNav(full, compact, 203)).toEqual({ compact: true, shown: 1 });
    expect(fitNav(full, compact, 10)).toEqual({ compact: true, shown: 0 });
  });

  it('copes with a bar that has no tabs', () => {
    expect(fitNav({ ...full, tabs: [] }, { ...compact, tabs: [] }, 200)).toEqual({ compact: false, shown: 0 });
  });
});
