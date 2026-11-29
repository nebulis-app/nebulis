import { describe, expect, it } from 'vitest';
import { planetShownBy } from '../../server/lib/seestar/native/imagingService.js';
import type { ScopeEvent } from '../../server/lib/seestar/scopeLink.js';

// Shapes taken from the server log of a real night: a Jupiter view ended, then a Venus view started on the same telescope.
const view = (state: string, name: string, extra: Record<string, unknown> = {}): ScopeEvent => ({
  Event: 'View', Timestamp: '126967.17', state, lapse_ms: 88504, mode: 'solar_sys', target_type: 'planet', cam_id: 0,
  target_ra_dec: [13.371703, -10.327814], target_name: name, lp_filter: false, planet_correction: false, ...extra,
}) as ScopeEvent;

describe('which planet the telescope says it is showing', () => {
  it('names the planet of a view that is working', () => {
    expect(planetShownBy(view('working', 'Venus'))).toBe('Venus');
  });

  it('ignores a view that is ending, which still names the planet it showed', () => {
    expect(planetShownBy(view('cancel', 'Jupiter'))).toBeNull();
    expect(planetShownBy(view('fail', 'Jupiter'))).toBeNull();
  });

  it('ignores anything that is not a planet view', () => {
    expect(planetShownBy(view('working', 'Moon', { target_type: 'moon' }))).toBeNull();
    expect(planetShownBy(view('working', 'M 81', { mode: 'star', target_type: 'dso' }))).toBeNull();
    expect(planetShownBy(view('working', 'Not a planet'))).toBeNull();
    expect(planetShownBy({ Event: 'Setting', state: 'working', mode: 'solar_sys', target_type: 'planet', target_name: 'Venus' } as ScopeEvent)).toBeNull();
  });
});
