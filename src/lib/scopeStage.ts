/**
 * What the telescope is doing right now, from what it reports about itself. A frame landing on its share says it was capturing a
 * moment ago, not that it is now: while it slews to a new object, plate solves or autofocuses, the last frames are still "recent".
 * So a step the scope reports as working wins over "capturing".
 */
import type { ScopeTelemetry } from './api/seestarScope';

export type ScopeStage = 'slewing' | 'solving' | 'focusing' | 'darks';
/** What the picture's cover and banner can say: the scope's own steps, and the arm opening at the start of a run. */
export type PanelStage = ScopeStage | 'arm';

/** The scope's view steps, most telling first: a focus run or a slew is what the user is waiting on, whatever else is also working. */
const STAGES: Array<[names: string[], stage: ScopeStage]> = [
  [['AutoFocus', 'FocuserMove'], 'focusing'],
  [['AutoGoto', 'AutoGotoStep', 'ScopeGoto'], 'slewing'],
  [['PlateSolve'], 'solving'],
  [['DarkLibrary'], 'darks'],
];

export function scopeStageOf(telemetry: Pick<ScopeTelemetry, 'activity'> | null | undefined): ScopeStage | null {
  const working = new Set([...(telemetry?.activity.stages ?? []), ...(telemetry?.activity.working ?? [])]);
  for (const [names, stage] of STAGES) if (names.some(n => working.has(n))) return stage;
  return null;
}
