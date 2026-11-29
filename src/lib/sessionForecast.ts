/**
 * What the control center works out about the rest of a night: how long a target stays worth shooting, whether the battery and the storage
 * outlast the night, and the telescope's events in plain words. Pure, so the rules can be tested without a telescope or a clock.
 */
import type { ScopeEvent } from './api/seestarScope';

export interface CurvePoint { time: string; alt: number }

export interface TargetWindow {
  altNow: number | null;
  peakAt: number;
  peakAlt: number;
  /** When it next falls below the limit. Null when it stays above for the rest of the night, or is already below with nothing to come. */
  dropsAt: number | null;
  /** When it next climbs above the limit, if it is below it now. */
  risesAt: number | null;
}

export function targetWindow(curve: readonly CurvePoint[], nowMs: number, minAlt: number): TargetWindow | null {
  const points = curve.map(p => ({ at: Date.parse(p.time), alt: p.alt })).filter(p => Number.isFinite(p.at));
  if (points.length === 0) return null;
  const peak = points.reduce((best, p) => (p.alt > best.alt ? p : best));
  const inNight = nowMs >= points[0].at && nowMs <= points[points.length - 1].at;
  const nearest = inNight ? points.reduce((best, p) => (Math.abs(p.at - nowMs) < Math.abs(best.at - nowMs) ? p : best)) : null;
  const ahead = points.filter(p => p.at >= nowMs);
  const above = (nearest?.alt ?? ahead[0]?.alt ?? minAlt - 1) >= minAlt;
  return {
    altNow: nearest?.alt ?? null,
    peakAt: peak.at,
    peakAlt: peak.alt,
    dropsAt: above ? ahead.find(p => p.alt < minAlt)?.at ?? null : null,
    risesAt: above ? null : ahead.find(p => p.alt >= minAlt)?.at ?? null,
  };
}

/** Minutes until the free space runs out at the rate it has been going, or null when the readings span too little or it has not fallen. */
export function storageMinutesLeft(samples: ReadonlyArray<{ at: number; freeGb: number | null }>): number | null {
  const points = samples.filter((s): s is { at: number; freeGb: number } => s.freeGb !== null);
  if (points.length < 2) return null;
  const first = points[0];
  const last = points[points.length - 1];
  const minutes = (last.at - first.at) / 60_000;
  const used = first.freeGb - last.freeGb;
  if (minutes < 2 || used < 0.005) return null;
  return Math.round(last.freeGb / (used / minutes));
}

export type Outlast =
  | { kind: 'outlasts' }
  /** Runs out `shortMin` minutes before the night ends, at `at`. */
  | { kind: 'short'; at: number; shortMin: number }
  /** Not enough readings yet, or the night's end is not known. */
  | { kind: 'unknown' };

export function outlastsNight(minutesLeft: number | null, readAtMs: number, nightEndMs: number | null): Outlast {
  if (minutesLeft === null || nightEndMs === null || nightEndMs <= readAtMs) return { kind: 'unknown' };
  const at = readAtMs + minutesLeft * 60_000;
  return at >= nightEndMs ? { kind: 'outlasts' } : { kind: 'short', at, shortMin: Math.round((nightEndMs - at) / 60_000) };
}

/** The parts of the telescope that mean something to the person imaging. Its other jobs (Sleep, for one) are left out of the list. */
const SUBJECTS: Record<string, string> = {
  Stack: 'stack', View: 'view', SecondView: 'wide', AutoFocus: 'autofocus', AutoGoto: 'goto', ScopeGoto: 'goto', PlateSolve: 'solve',
  SaveImage: 'save', DarkLibrary: 'darks', Exposure: 'exposure', ContinuousExposure: 'exposure',
};
const STATES: Record<string, string> = { working: 'started', start: 'started', complete: 'finished', cancel: 'canceled', fail: 'failed' };

export type PlainEvent =
  | { at: string; kind: 'frames'; count: number }
  | { at: string; kind: 'job'; subject: string; state: string; failed: boolean };

/**
 * The telescope's events, newest first, as things a person would say. A run of frames becomes one line with a count, and the stack saying
 * "working" around each frame is dropped, because the frames already say that. An event with no plain name is left out, not shown raw.
 */
export function plainEvents(events: readonly ScopeEvent[], limit: number): PlainEvent[] {
  const out: PlainEvent[] = [];
  for (const event of events) {
    if (event.event === 'Stack' && event.state === 'frame_complete') {
      const last = out[out.length - 1];
      if (last?.kind === 'frames') last.count += 1;
      else out.push({ at: event.at, kind: 'frames', count: 1 });
      continue;
    }
    const subject = SUBJECTS[event.event];
    const state = event.state ? STATES[event.state] : undefined;
    if (!subject || !state) continue;
    if (event.event === 'Stack' && state === 'started') continue;
    out.push({ at: event.at, kind: 'job', subject, state, failed: state === 'failed' });
  }
  return out.slice(0, limit);
}
