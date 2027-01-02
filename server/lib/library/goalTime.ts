/**
 * How much of an object's time counts toward an integration goal. A goal is the depth wanted for the picture, and every
 * panel of a mosaic needs that depth, so a mosaic counts what its panels have on average. Time a panel has beyond the
 * goal does not make up for another that is short: a mosaic reaches its goal when its last panel does.
 *
 * The time itself comes from the night record; this only judges it.
 */
import { layoutOfKey } from './mosaicLayout.js';
import type { NightPart } from './nightRecord.js';

/**
 * What the picture has everywhere, up to `goal`, when some of it was shot in panels. `layouts` holds what each panel has,
 * per layout (mosaicLayout.ts); `shared` is what is not divided, such as the plain field beside its mosaic, and counts
 * for every panel.
 *
 * Two layouts of one target lie over each other in a way nobody recorded. Each panel is taken to have the other layouts'
 * average on top of its own, and the layout that is furthest behind decides.
 */
export function acrossPanels(layouts: readonly (readonly number[])[], shared: number, goal: number): { done: number; panels: number | null } {
  const sum = (list: readonly number[]) => list.reduce((s, x) => s + x, 0);
  const divided = layouts.filter(l => l.length > 1);
  const whole = shared + sum(layouts.filter(l => l.length < 2).flat());
  if (divided.length === 0) return { done: whole, panels: null };
  const averages = divided.map(l => sum(l) / l.length);
  const done = divided.map((l, i) => {
    const under = whole + sum(averages.filter((_, j) => j !== i));
    return sum(l.map(x => Math.min(goal, x + under))) / l.length;
  });
  return { done: Math.min(...done), panels: Math.max(...divided.map(l => l.length)) };
}

export interface GoalTime {
  /** What counts toward the goal, in seconds. */
  sec: number;
  /** The mosaic's panels, when the time is spread over two or more; else null and `sec` is all the time. */
  panels: number | null;
}

/** `goalSec` null: no goal, so each panel's time counts in full and `sec` is their average. */
export function goalTime(parts: readonly Pick<NightPart, 'shotSec' | 'panels'>[], goalSec: number | null): GoalTime {
  const layouts = new Map<string, Map<string, number>>();
  let shared = 0;
  for (const part of parts) {
    shared += part.shotSec;
    for (const [key, sec] of Object.entries(part.panels ?? {})) {
      const layout = layouts.get(layoutOfKey(key)) ?? new Map<string, number>();
      layouts.set(layoutOfKey(key), layout.set(key, (layout.get(key) ?? 0) + sec));
      shared -= sec;
    }
  }
  const { done, panels } = acrossPanels([...layouts.values()].map(l => [...l.values()]), Math.max(0, shared), goalSec ?? Infinity);
  return { sec: done, panels };
}
