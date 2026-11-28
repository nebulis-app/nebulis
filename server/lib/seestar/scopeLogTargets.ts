/**
 * Which object the telescope was pointing at, and when, worked out from the pointing a session logged. The log keeps one target name per
 * session, which is wrong for a plan that visits several objects; the pointing says where it really was, and the catalog says what is
 * there.
 */
import { angularSeparationDeg } from '../annotate/wcs.js';
import { nearestObject, DEFAULT_FIELD_DEG } from './nowImaging.js';
import type { LogSample } from './scopeLogStore.js';

export interface TargetRun {
  from: string;
  to: string;
  /** The catalog object nearest the middle of the field, or null where the field holds none. */
  label: string | null;
}

/** The mount moving this far from where a run began means it slewed to something else. A dither is a few arcseconds. */
const SLEW_DEG = 1;
/** Fewer readings than this is the mount passing through on a slew, not a target. */
const MIN_READINGS = 3;
/** The field's long side, as the Seestar's portrait frame. */
const FIELD_DEG = DEFAULT_FIELD_DEG;

interface Run { first: LogSample; last: LogSample; count: number; raDeg: number; decDeg: number }

export function targetRuns(samples: LogSample[]): TargetRun[] {
  const runs: Run[] = [];
  for (const s of samples) {
    if (s.raHours === null || s.decDeg === null) continue;
    const raDeg = s.raHours * 15;
    const current = runs[runs.length - 1];
    if (current && angularSeparationDeg(current.raDeg, current.decDeg, raDeg, s.decDeg) <= SLEW_DEG) {
      current.last = s;
      current.count++;
    } else {
      runs.push({ first: s, last: s, count: 1, raDeg, decDeg: s.decDeg });
    }
  }
  const settled = runs.filter(r => r.count >= MIN_READINGS);
  const named: TargetRun[] = settled.map(r => ({ from: r.first.at, to: r.last.at, label: nearestObject({ raDeg: r.raDeg, decDeg: r.decDeg }, FIELD_DEG)?.label ?? null }));
  // Coming back to the same object after a refocus or a slew away and back is one stretch on the strip, not two.
  const merged: TargetRun[] = [];
  for (const run of named) {
    const last = merged[merged.length - 1];
    if (last && last.label === run.label) last.to = run.to;
    else merged.push(run);
  }
  return merged;
}
