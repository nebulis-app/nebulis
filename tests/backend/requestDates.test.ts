import { describe, expect, it } from 'vitest';
import { DwarfExportBodySchema } from '../../server/lib/dwarfSchedule/schemas';
import { PanelPlanBodySchema } from '../../server/lib/seestar/panelPlan';
import { telescopePlanBody } from '../../server/lib/seestar/controlSchemas';

const panels = [{ name: 'M31 r1c1', raHours: 0.7, decDeg: 41, startMinute: 1200, minutes: 20 }];
const issues = (r: { success: boolean; error?: { issues: { path: PropertyKey[] }[] } }) => r.error?.issues.map(i => i.path[0]) ?? [];

describe('plans for a telescope name a day that exists', () => {
  const bodies = {
    'a DWARF schedule': (d: string) => issues(DwarfExportBodySchema.safeParse({ night: d, telescopeId: 't', sessionIds: [1] })).includes('night'),
    'a Seestar plan': (d: string) => issues(telescopePlanBody.safeParse({ telescopeId: 't', sessionIds: [1], date: d })).includes('date'),
    'a mosaic plan': (d: string) => issues(PanelPlanBodySchema.safeParse({ telescopeId: 't', panels, date: d })).includes('date'),
  };
  it.each(Object.entries(bodies))('%s', (_name, refuses) => {
    expect(['2026-02-30', '2026-13-45', '2026-02-29', '30/05/2026'].map(refuses)).toEqual([true, true, true, true]);
    expect(['2026-12-26', '2028-02-29'].map(refuses)).toEqual([false, false]);
  });
});
