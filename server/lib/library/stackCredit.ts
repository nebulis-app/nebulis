/**
 * How many frames each of one object's stacked files adds to the time it was shot.
 *
 * A stack's frame count is not always new work. A `DSO_Stacked_` file is a re-stack made in the Seestar app, and it
 * holds a running total: a 1,466 frame re-stack was 839 + 627 from two nights before it, and the next, 1,497, added
 * 31. So a re-stack adds only what is beyond the frames already counted. Ported from the iPhone and Mac apps
 * (`StackIntegration` in `LocalBackendLibrary.swift`); change them together.
 *
 * One rule is the server's alone: a re-stack with FEWER frames than already counted (the app drops bad frames when it
 * re-stacks) is ignored when an ordinary stack covers its night (`stacksThatCount`). The phone counts it in full.
 */
import { isDeviceRestackName, stacksThatCount } from '../telescopeFiles.js';

export interface StackFacts {
  fileName: string;
  /** The observing night the library files it under. */
  night: string;
  frames: number;
  exposureSec: number;
  telescopeId: string | null;
}

/** When the file was written, as digits that sort: a re-stack holds the stacks saved before it. */
function savedKey({ fileName, night }: StackFacts): string {
  const digits = fileName.split(/\D+/);
  const date = digits.find(d => d.length === 8 && d.startsWith('20'));
  const time = digits.find(d => d.length === 6 || d.length === 9);
  return date && time ? date + time.slice(0, 6) : night;
}

/** Each stack that adds something, with the frames it adds. Pass one entry per stack (not its JPEG and FITS both). */
export function creditStacks<T>(stacks: readonly T[], of: (stack: T) => StackFacts): Map<T, number> {
  // Frame counts only compare at one exposure on one telescope.
  const groups = new Map<string, T[]>();
  for (const stack of stacks) {
    const key = `${of(stack).telescopeId ?? ''}|${of(stack).exposureSec}`;
    const group = groups.get(key);
    if (group) group.push(stack); else groups.set(key, [stack]);
  }

  const credit = new Map<T, number>();
  for (const group of groups.values()) {
    const covered = new Set(group);
    for (const stack of stacksThatCount(group, of)) covered.delete(stack);
    const ordered = group
      .map(stack => ({ stack, facts: of(stack), merge: isDeviceRestackName(of(stack).fileName), saved: savedKey(of(stack)) }))
      .sort((a, b) => a.saved.localeCompare(b.saved) || Number(a.merge) - Number(b.merge) || a.facts.fileName.localeCompare(b.facts.fileName));
    let counted = 0;
    for (const { stack, facts, merge } of ordered) {
      let added = facts.frames;
      if (merge && counted > 0 && facts.frames >= counted) {
        added = facts.frames - counted;
        counted = facts.frames;
      } else if (merge && covered.has(stack)) {
        added = 0;
      } else {
        counted += facts.frames;
      }
      if (added > 0) credit.set(stack, added);
    }
  }
  return credit;
}

/** Frames and seconds one record of a night reports. */
export interface NightFigure {
  frames: number;
  exposureSec: number;
}

/**
 * A night of one object counts the longer of its two records, never both: the synced sub-frames, or what the device
 * recorded (its sidecar, else its stacks).
 */
function longerRecord(subs: NightFigure | null, recorded: NightFigure | null): 'subs' | 'recorded' | null {
  if (recorded && recorded.exposureSec > (subs?.exposureSec ?? 0)) return 'recorded';
  return subs ? 'subs' : null;
}

/**
 * What the device's record of a night holds beyond the sub-frames that are here, by filter. Empty when the sub-frames
 * are the longer record. Goes to the filters the record says are short, so a two-filter night stays two filters.
 */
export function beyondSubFrames(subs: ReadonlyMap<string, NightFigure>, recorded: ReadonlyMap<string, NightFigure>): Map<string, NightFigure> {
  const total = (figures: ReadonlyMap<string, NightFigure>): NightFigure => [...figures.values()]
    .reduce((sum, f) => ({ frames: sum.frames + f.frames, exposureSec: sum.exposureSec + f.exposureSec }), { frames: 0, exposureSec: 0 });
  const have = total(subs);
  const said = total(recorded);
  const out = new Map<string, NightFigure>();
  if (longerRecord(subs.size > 0 ? have : null, said) !== 'recorded') return out;

  const short = [...recorded]
    .map(([filter, r]) => ({ filter, sec: Math.max(0, r.exposureSec - (subs.get(filter)?.exposureSec ?? 0)) }))
    .filter(s => s.sec > 0);
  const shortSec = short.reduce((n, s) => n + s.sec, 0);
  const extraFrames = Math.max(0, said.frames - have.frames);
  let framesLeft = extraFrames;
  short.forEach((s, i) => {
    const share = s.sec / shortSec;
    const frames = i === short.length - 1 ? framesLeft : Math.round(extraFrames * share);
    framesLeft -= frames;
    out.set(s.filter, { frames, exposureSec: (said.exposureSec - have.exposureSec) * share });
  });
  return out;
}
