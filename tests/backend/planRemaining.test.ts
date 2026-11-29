import { describe, expect, it } from 'vitest';
import { remainingPlan } from '../../server/lib/seestar/native/planHandoff';

const TZ = 'America/Chicago';
/** 01:10 on Nov 15 in Chicago (CST, UTC-6): minute 1510 of the plan dated Nov 14. */
const NOW = Date.parse('2026-11-15T07:10:00Z');

const item = (id: number, name: string, start: number, duration: number, extra: Record<string, unknown> = {}) => ({
  target_id: id, target_name: name, alias_name: name, target_ra_dec: [2.5, 40.25], lp_filter: false, start_min: start, duration_min: duration, skip: false, ...extra,
});
const held = (list: unknown[], extra: Record<string, unknown> = {}) => ({
  update_time_seestar: '2026.11.14', plan_name: 'Nebulis plan', plan_target_af: false, viewplan_gohome: true, list, ...extra,
});
const night = () => held([
  item(1000000001, 'Triangulum Galaxy', 1270, 140, { state: 'complete' }),
  item(1000000002, 'Double Cluster', 1410, 70, { state: 'complete' }),
  item(1000000003, 'Salt and Pepper', 1480, 80, { state: 'working' }),
  item(1000000004, "Bode's Galaxy", 1560, 180),
]);

describe('what is left of a telescope plan', () => {
  it('keeps the block that is running and the ones still to come, and drops the ones that are done', () => {
    const left = remainingPlan(night(), NOW, TZ);
    expect(left?.plan.targets.map(t => t.name)).toEqual(['Salt and Pepper', "Bode's Galaxy"]);
  });

  it('keeps the running block\'s own start, even though it is already past, so it ends when it was planned to end', () => {
    const left = remainingPlan(night(), NOW, TZ);
    expect(left?.plan.targets[0]).toMatchObject({ startMinute: 1480, durationMinutes: 80 });
    expect(left?.plan.targets[1]).toMatchObject({ startMinute: 1560, durationMinutes: 180 });
  });

  it('keeps the date, the name and the options the plan was sent with', () => {
    const left = remainingPlan(night(), NOW, TZ);
    expect(left?.plan).toMatchObject({ date: '2026.11.14', name: 'Nebulis plan' });
    expect(left?.options).toEqual({ autofocusEachTarget: false, goHomeWhenDone: true });
    expect(remainingPlan(held(night().list, { plan_target_af: true, viewplan_gohome: false }), NOW, TZ)?.options).toEqual({ autofocusEachTarget: true, goHomeWhenDone: false });
  });

  it('hands the target back as the plan stored it (J2000), with its id, filter and mosaic', () => {
    const list = [item(1000000009, 'M45', 1480, 80, { state: 'working', lp_filter: true, mosaic: { scale: 1.6, angle: 12, star_map_angle: 0 } })];
    expect(remainingPlan(held(list), NOW, TZ)?.plan.targets[0]).toEqual({
      targetId: 1000000009, name: 'M45', raHours: 2.5, decDegrees: 40.25, lightPollutionFilter: true, startMinute: 1480, durationMinutes: 80,
      mosaic: { scale: 1.6, angle: 12, starMapAngle: 0 },
    });
  });

  it('drops a block that is skipped, failed or has all but ended, and keeps one with time left', () => {
    const list = [
      item(1, 'Skipped', 1560, 60, { skip: true }),
      item(2, 'Failed', 1560, 60, { state: 'fail' }),
      item(3, 'Nearly over', 1480, 33),
      item(4, 'Time left', 1480, 36),
    ];
    // 1510 now: "Nearly over" ends at 1513, three minutes left, under the five that are worth a restart; "Time left" has six.
    expect(remainingPlan(held(list), NOW, TZ)?.plan.targets.map(t => t.name)).toEqual(['Time left']);
  });

  it('is nothing when nothing is left to run', () => {
    expect(remainingPlan(held([item(1, 'Done', 1270, 140, { state: 'complete' })]), NOW, TZ)).toBeNull();
    expect(remainingPlan(held([]), NOW, TZ)).toBeNull();
  });

  it('reads the time on the plan\'s own date, so a plan running past midnight still counts', () => {
    // 22:00 the evening of the plan's date is minute 1320: the block at 1480 has not started, and the one ending at 1400 is still on.
    const eveningNow = Date.parse('2026-11-15T04:00:00Z');
    const list = [item(1, 'Evening', 1300, 100, { state: 'working' }), item(2, 'Later', 1480, 80)];
    expect(remainingPlan(held(list), eveningNow, TZ)?.plan.targets.map(t => t.name)).toEqual(['Evening', 'Later']);
  });

  it('is nothing for something that is not a plan', () => {
    expect(remainingPlan(null, NOW, TZ)).toBeNull();
    expect(remainingPlan({ list: 'x' }, NOW, TZ)).toBeNull();
    expect(remainingPlan(held([item(1, 'No date', 1480, 80)], { update_time_seestar: 'soon' }), NOW, TZ)).toBeNull();
  });
});
