/**
 * The order the server's ranking gives targets (server/lib/best). A server without it sends no `best`, and the lists
 * keep the order they had. Never sort by a score: two objects that both show 87 still have an order.
 */
import type { PlannerTarget } from './api/planner';

type Ranked = Pick<PlannerTarget, 'best' | 'tonightRank' | 'bestTonightScore'>;

/** Higher comes first, for "Best tonight". */
export function bestOrder(t: Ranked): number {
  // Above every score an object without a place could have.
  return t.best ? 2 + 1 / t.best.rank : t.tonightRank ?? t.bestTonightScore ?? 0;
}
