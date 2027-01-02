/**
 * Which stacks an object's nights make. The frames and their calibration come from the plan of "Export for stacking", so a
 * stack made here and one made elsewhere from the export use the same files.
 */
import crypto from 'crypto';
import { isUngradedObject } from '../ungradedObjects.js';
import { panelKeysOf } from '../library/mosaicLayout.js';
import { buildStackingPlan, calibrationFiles, groupIdOf, type LightInfo, type PlanGroup } from '../library/stackingExport.js';
import { comparePanels, rowColumnPanel } from '../mosaicPanel.js';
import type { FrameHint } from './engine.js';
import type { MasterInput } from './masters.js';

/** `partial`: some of the stack's frames have a match and others do not. */
export type CalibrationState = 'matched' | 'partial' | 'missing' | 'notNeeded';

export interface PlannedFrame {
  path: string;
  relPath: string;
  exposureSec: number | null;
  gain: number | null;
  night: string;
  /** Index into `calibrations`, -1 for none. */
  calibration: number;
  bytes: number;
  hint: FrameHint | null;
}

export interface StackSpec {
  /** The same frames, filter and telescope give the same id, so a page can name a stack it was shown. */
  id: string;
  filter: string | null;
  /** The telescope, when the nights hold frames of several. */
  rigLabel: string | null;
  panel: string | null;
  /** The only gain, or null when the frames have several or none; `gains` lists them all. */
  gain: number | null;
  /** Distinct gains in the stack, sorted. More than one only when gains were combined. */
  gains: (number | null)[];
  /** Whether frames of different gains were put in this stack. */
  combineGains: boolean;
  binning: number | null;
  exposures: { seconds: number | null; frames: number }[];
  nights: string[];
  frames: PlannedFrame[];
  calibrations: MasterInput[];
  /** Kept frames, which are the ones that go in. */
  totalFrames: number;
  /** All of this filter and telescope, rejected ones too. */
  shotFrames: number;
  exposureSec: number;
  /** `bias` covers flat darks too: either one does its job. */
  calibration: { dark: CalibrationState; flat: CalibrationState; bias: CalibrationState };
}

/** Gains, binnings and sensor sizes cannot be combined unless `combineGains` is asked for; different exposures of one filter can. */
const stackKey = (l: LightInfo, panel: string | null, combineGains: boolean): string =>
  JSON.stringify([l.rigSet ?? null, l.filter, combineGains ? '*' : l.gain, l.binning, l.rig?.sensorPx ?? null, panel]);

export interface StackPlanOptions {
  /** One stack across gains, with each gain still judged and calibrated on its own. */
  combineGains?: boolean;
}

export async function planStacks(objectId: string, nights: string[], options: StackPlanOptions = {}): Promise<{ stacks: StackSpec[]; unmeasured: number }> {
  const combineGains = options.combineGains === true;
  if (isUngradedObject(objectId)) return { stacks: [], unmeasured: 0 };
  const data = await buildStackingPlan(objectId, nights);
  const groups = new Map(data.plan.groups.map(g => [g.id, g]));
  const rigLabels = new Map((data.plan.rigs ?? []).map(r => [r.id, r.label]));

  // A DWARF's panel numbers mean another place on another night, so its nights are joined by where the panels point.
  const placed = panelKeysOf(objectId);
  const panelOf = (l: LightInfo) => rowColumnPanel(objectId, l.fileName) ?? placed(l.relPath, l.fileName);

  const byStack = new Map<string, LightInfo[]>(), shot = new Map<string, number>();
  for (const light of data.lights) {
    const key = stackKey(light, panelOf(light), combineGains), list = byStack.get(key);
    shot.set(key, (shot.get(key) ?? 0) + 1);
    if (!light.kept) continue;
    if (list) list.push(light); else byStack.set(key, [light]);
  }

  const filesOf = (pick: PlanGroup['dark']): string[] => calibrationFiles(data, pick).map(f => f.path).sort();
  const stacks = [...byStack].map(([key, lights]): StackSpec => {
    const [first] = lights;
    const calibrations: MasterInput[] = [], indexes = new Map<string, number>();
    const used = new Set<PlanGroup>();
    const frames = lights.map((l): PlannedFrame => {
      const group = groups.get(groupIdOf(l));
      if (group) used.add(group);
      return {
        path: l.abs, relPath: l.relPath, exposureSec: l.exposureSec, gain: l.gain, night: l.night, bytes: l.bytes, hint: l.measured ?? null,
        calibration: group && !l.precalibrated ? indexOf(group) : -1,
      };
    });
    function indexOf(group: PlanGroup): number {
      const input: MasterInput = { darks: filesOf(group.dark), flats: filesOf(group.flat), flatDarks: filesOf(group.flatDark), bias: filesOf(group.bias) };
      if (Object.values(input).every(list => list.length === 0)) return -1;
      const id = JSON.stringify(input);
      const known = indexes.get(id);
      if (known !== undefined) return known;
      indexes.set(id, calibrations.length);
      return calibrations.push(input) - 1;
    }
    const counts = new Map<number | null, number>();
    for (const l of lights) counts.set(l.exposureSec, (counts.get(l.exposureSec) ?? 0) + 1);
    const gains = [...new Set(lights.map(l => l.gain))].sort((a, b) => (a ?? -1) - (b ?? -1));
    return {
      id: crypto.createHash('sha1').update(key).digest('hex').slice(0, 12),
      filter: first.filter,
      rigLabel: first.rigSet ? rigLabels.get(first.rigSet) ?? null : null,
      panel: panelOf(first)?.split('|').pop() ?? null,
      gain: gains.length === 1 ? gains[0] : null,
      gains,
      combineGains,
      binning: first.binning,
      exposures: [...counts].map(([seconds, n]) => ({ seconds, frames: n })).sort((a, b) => (a.seconds ?? 0) - (b.seconds ?? 0)),
      nights: [...new Set(lights.map(l => l.night))].sort(),
      frames,
      calibrations,
      totalFrames: frames.length,
      shotFrames: shot.get(key) ?? frames.length,
      exposureSec: lights.reduce((sum, l) => sum + (l.exposureSec ?? 0), 0),
      calibration: calibrationOf([...used]),
    };
  });
  const text = (a: string | null, b: string | null): number => (a ?? '').localeCompare(b ?? '');
  stacks.sort((a, b) => text(a.rigLabel, b.rigLabel) || text(a.filter, b.filter) || comparePanels(a.panel ?? '0-0', b.panel ?? '0-0') || (a.gain ?? 0) - (b.gain ?? 0) || (a.binning ?? 0) - (b.binning ?? 0));
  return { stacks, unmeasured: Object.values(data.plan.unmeasuredByNight).reduce((sum, n) => sum + n, 0) };
}

function calibrationOf(groups: PlanGroup[]): StackSpec['calibration'] {
  const raw = groups.filter(g => !g.precalibrated);
  const state = (needing: PlanGroup[], has: (g: PlanGroup) => boolean): CalibrationState => {
    const found = needing.filter(has).length;
    if (needing.length === 0) return 'notNeeded';
    return found === needing.length ? 'matched' : found > 0 ? 'partial' : 'missing';
  };
  return {
    dark: state(raw, g => g.dark !== null),
    flat: state(raw, g => g.flat !== null),
    // A dark holds the bias already, so it is only for frames without a dark and for flats.
    bias: state(raw.filter(g => !g.dark || g.flat), g => g.bias !== null || (g.dark !== null && g.flatDark !== null)),
  };
}
