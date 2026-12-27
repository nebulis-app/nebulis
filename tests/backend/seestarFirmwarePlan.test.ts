import { describe, expect, it } from 'vitest';
import { buildFirmwarePlan, targetIdFor } from '../../server/lib/seestar/native/planHandoff.js';
import type { PlanRunBlock } from '../../server/lib/seestar/controlTypes.js';
import { wantsLightPollutionFilter } from '../../server/lib/seestar/planBlocks.js';

const block = (sessionId: number, name: string, start: string, end: string, filter: string | null = null, lightPollutionFilter = false): PlanRunBlock => ({
  sessionId, objectId: name, objectName: name, raHours: 5.588, decDeg: -5.39, startMs: Date.parse(start), endMs: Date.parse(end), filter, lightPollutionFilter,
});

describe('the plan handed to the telescope', () => {
  // 19:30 CDT on 31 October is 00:30 UTC on 1 November: the site's clock decides the date and the minutes, not UTC.
  const blocks = [
    block(1, 'M31', '2026-11-01T00:30:00Z', '2026-11-01T02:45:00Z'),
    block(2, 'M42', '2026-11-01T04:30:00Z', '2026-11-01T08:30:00Z', 'LP', true),
  ];

  it('reads the date and the start minutes on the observing site\'s clock', () => {
    const plan = buildFirmwarePlan(blocks, 'America/Chicago');
    expect(plan.date).toBe('2026.10.31');
    expect(plan.targets.map(t => t.startMinute)).toEqual([19 * 60 + 30, 23 * 60 + 30]);
    expect(plan.targets.map(t => t.durationMinutes)).toEqual([135, 240]);
  });

  it('keeps a block after midnight counting on from the plan\'s date', () => {
    const late = [...blocks, block(3, 'M81', '2026-11-01T08:30:00Z', '2026-11-01T10:00:00Z')];
    expect(buildFirmwarePlan(late, 'America/Chicago').targets[2].startMinute).toBe(27 * 60 + 30);
  });

  it('asks for the light pollution filter on a block shot through one, and gives each target a steady ten digit id', () => {
    const plan = buildFirmwarePlan(blocks, 'America/Chicago');
    expect(plan.targets.map(t => t.lightPollutionFilter)).toEqual([false, true]);
    expect(plan.targets.map(t => t.targetId)).toEqual([targetIdFor(1), targetIdFor(2)]);
    expect(String(targetIdFor(1))).toHaveLength(10);
  });

  it('forces the filter on for every block when the whole plan asks for it', () => {
    expect(buildFirmwarePlan(blocks, 'America/Chicago', 'x', true).targets.map(t => t.lightPollutionFilter)).toEqual([true, true]);
  });

  it('keeps a mosaic panel\'s own target id when it shares a plan with a session', () => {
    const panel: PlanRunBlock = {
      ...block(1, 'M31 r1c1', '2026-11-01T03:00:00Z', '2026-11-01T03:30:00Z', 'LP', true),
      targetId: 1_400_000_000,
    };
    const plan = buildFirmwarePlan([block(7, 'M42', '2026-11-01T02:00:00Z', '2026-11-01T02:30:00Z'), panel], 'America/Chicago');
    expect(plan.targets.map(t => t.targetId)).toEqual([targetIdFor(7), 1_400_000_000]);
  });

  it('sends a name the telescope can use for a folder', () => {
    const comet = block(9, 'C/2025 R3 (PANSTARRS)', '2026-11-01T02:00:00Z', '2026-11-01T02:30:00Z');
    expect(buildFirmwarePlan([comet], 'America/Chicago').targets[0].name).toBe('C-2025 R3 (PANSTARRS)');
  });

  it('an empty list is an empty plan', () => {
    expect(buildFirmwarePlan([], 'America/Chicago').targets).toEqual([]);
  });
});

describe('which blocks use the LP filter', () => {
  const typeOf = (id: string): string | undefined => (id === 'M42' ? 'Emission Nebula' : id === 'M31' ? 'Galaxy' : undefined);
  const wants = (filter: string | null, filterBand: 'broadband' | 'narrowband' | null, objectId: string): boolean =>
    wantsLightPollutionFilter({ filter, filterBand, objectId }, typeOf);

  it('reads a narrowband filter name, even with no band set', () => expect(wants('D2', null, 'M31')).toBe(true));
  it('lets a broadband filter name beat a narrowband band', () => expect(wants('LPro', 'narrowband', 'M42')).toBe(false));
  it('respects an explicit broadband choice on a nebula', () => expect(wants(null, 'broadband', 'M42')).toBe(false));
  it('uses the stored band when there is no filter name', () => expect(wants(null, 'narrowband', 'M31')).toBe(true));
  it('falls back to the object type', () => {
    expect(wants(null, null, 'M42')).toBe(true);
    expect(wants(null, null, 'M31')).toBe(false);
  });
  it('is off for an object the catalog does not know', () => expect(wants(null, null, 'NOPE')).toBe(false));
});
