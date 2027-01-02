/**
 * Picks tonight's targets so the grid is not ten of one thing: the best of each type family in turn
 * until it is full. The idea is jjmartres's (PR #16).
 */
import { bestOrder } from '../../lib/best';
import type { PlannerTarget } from '../../lib/api/planner';
import { exploreCategoryForType } from '../../lib/exploreCategory';

export type TargetFamily = 'nebula' | 'galaxy' | 'cluster' | 'supernova' | 'doubleStar' | 'other';

const FAMILIES: TargetFamily[] = ['nebula', 'galaxy', 'cluster', 'supernova', 'doubleStar', 'other'];

/** A shuffle picks among this many of a family's best, so it never digs down into poor objects. */
const SHUFFLE_DEPTH = 12;

export function targetFamily(type: string): TargetFamily {
  const category = exploreCategoryForType(type);
  if (category === 'galaxies' || category === 'galaxy-groups') return 'galaxy';
  if (category === 'clusters') return 'cluster';
  if (category === 'supernova-remnants') return 'supernova';
  if (category) return 'nebula';
  return type.toLowerCase().includes('double') ? 'doubleStar' : 'other';
}

export function targetRank(target: PlannerTarget): number {
  return bestOrder(target);
}

/** Pass `random` to shuffle; without it the answer is the same every time. */
export function mixTargets(targets: PlannerTarget[], count: number, random?: () => number): PlannerTarget[] {
  const queues = FAMILIES.map(family => {
    const best = targets.filter(t => targetFamily(t.type) === family).sort((a, b) => targetRank(b) - targetRank(a));
    if (!random) return best;
    const top = best.slice(0, SHUFFLE_DEPTH);
    for (let i = top.length - 1; i > 0; i--) {
      const j = Math.floor(random() * (i + 1));
      [top[i], top[j]] = [top[j], top[i]];
    }
    return [...top, ...best.slice(SHUFFLE_DEPTH)];
  });
  const picked: PlannerTarget[] = [];
  for (let round = 0; picked.length < count && queues.some(q => round < q.length); round++) {
    for (const queue of queues) {
      if (round < queue.length && picked.length < count) picked.push(queue[round]);
    }
  }
  return picked;
}

/** A repeatable random sequence, so a shuffled grid holds still when the data refreshes. */
export function seededRandom(seed: number): () => number {
  let state = seed;
  return () => {
    state = (state + 0x6d2b79f5) | 0;
    let value = Math.imul(state ^ (state >>> 15), 1 | state);
    value = (value + Math.imul(value ^ (value >>> 7), 61 | value)) ^ value;
    return ((value ^ (value >>> 14)) >>> 0) / 4294967296;
  };
}
