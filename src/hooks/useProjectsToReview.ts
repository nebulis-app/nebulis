import { useQueries } from '@tanstack/react-query';
import type { ProjectSummary } from '../lib/api/projects';
import { frameNightsQuery, reviewStateOf } from '../lib/frameReview/useFrameNights';

/** The projects whose frames still wait for a decision, so a list's chip agrees with the project's own page. Only the
 *  statuses the chip would change are asked about, with the request the page makes. */
export function useProjectsToReview(projects: readonly ProjectSummary[]): ReadonlySet<string> {
  const asked = projects.filter(p => p.status === 'ready' || p.status === 'pictureReady');
  return useQueries({
    queries: asked.map(p => frameNightsQuery(p.objectId, [...p.nights].sort((a, b) => b.localeCompare(a)), p.subFrames > 0, false)),
    combine: results => new Set(asked
      .filter((p, i) => reviewStateOf(results[i].data?.nights, p.nights.length).toDecide > 0)
      .map(p => p.id)),
  });
}
