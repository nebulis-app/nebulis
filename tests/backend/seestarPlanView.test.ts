import { describe, expect, it } from 'vitest';
import { describeFirmwarePlan } from '../../server/lib/seestar/native/planView.js';

// The plan as the telescope reported it on 2026-11-09, trimmed to what is read.
const plan = {
  update_time_seestar: '2026.11.08',
  plan_name: 'Plan',
  plan_target_af: false,
  viewplan_gohome: true,
  list: [
    { target_name: 'SH2-157', alias_name: 'SH2-157', target_ra_dec: [23.268108, 60.050495], state: 'complete', lapse_ms: 3_992_604, stack_total_sec: 2380, start_min: 1040, duration_min: 290, skip: false, lp_filter: false,
      output_file: { path: 'MyWorks/SH2-157', files: [{ name: 'Stacked_238_SH2-157_10.0s_IRCUT_20261108-221002.fit' }] } },
    { target_name: 'NGC 925', alias_name: 'NGC 925', target_ra_dec: [2.455164, 33.580845], state: 'working', lapse_ms: 1, start_min: 1560, duration_min: 170, skip: false, lp_filter: true },
    { target_name: 'M 31', target_ra_dec: [0.712, 41.269], state: 'idle', start_min: 1730, duration_min: 60, skip: true },
    { target_name: 'M 81', target_ra_dec: [9.926, 69.07], state: 'idle', start_min: 1790, duration_min: 60, skip: false },
  ],
};
const site = { latitude: 41.6, longitude: -93.6 };
const now = new Date('2026-11-09T08:55:00Z');

describe('describeFirmwarePlan', () => {
  const view = describeFirmwarePlan(plan, site, now);

  it('reads where each target stands and which one is being imaged', () => {
    expect(view.targets.map(t => t.status)).toEqual(['done', 'now', 'skipped', 'next']);
    expect(view.currentIndex).toBe(1);
    expect(view.goHomeWhenDone).toBe(true);
  });

  it('finds the catalog object for a name written the telescope\'s way', () => {
    expect(view.targets.map(t => t.objectId)).toEqual(['Sh2-157', 'NGC925', 'M31', 'M81']);
  });

  it('finds the catalog object for a block named the way people name it, so each row gets its picture', () => {
    const named = describeFirmwarePlan({
      plan_name: 'Plan', list: [
        { target_name: 'Tadpoles Nebula', state: 'working', start_min: 1230, duration_min: 70 },
        { target_name: 'Jellyfish Nebula', state: 'idle', start_min: 1300, duration_min: 90 },
        { target_name: 'NGC4236', state: 'idle', start_min: 1390, duration_min: 110 },
        { target_name: "Tiger's Eye Galaxy", state: 'idle', start_min: 1500, duration_min: 110 },
        { target_name: 'A Name Nobody Catalogued', state: 'idle', start_min: 1600, duration_min: 30 },
      ],
    }, site, now);
    expect(named.targets.map(t => t.objectId)).toEqual(['IC410', 'IC443', 'NGC4236', 'NGC2841', null]);
  });

  it('reads the slot, filter and what was captured', () => {
    expect(view.targets[0]).toMatchObject({ startMinute: 1040, durationMinutes: 290, stackedFrames: 238, integrationSeconds: 2380 });
    expect(view.targets[1]).toMatchObject({ lightPollutionFilter: true, stackedFrames: null, integrationSeconds: null });
  });

  it('says how high each target is now, and whether it is rising', () => {
    const ngc925 = view.targets[1];
    expect(ngc925.altitudeNow).toBeGreaterThan(30);
    // It peaked around 11 PM, so by 2:55 AM it is going down. M 81 is east of the meridian and still climbing.
    expect(ngc925.rising).toBe(false);
    expect(view.targets[3].rising).toBe(true);
    expect(view.targets[0].altitudeNow).not.toBeNull();
  });

  it('leaves altitude out without a site position and survives a plan that is not shaped like one', () => {
    expect(describeFirmwarePlan(plan, { latitude: null, longitude: null }, now).targets[1].altitudeNow).toBeNull();
    expect(describeFirmwarePlan(null, site, now).targets).toEqual([]);
    expect(describeFirmwarePlan({ list: 'no' }, site, now).currentIndex).toBeNull();
  });
});
