import type { ProjectSummary } from './api/projects';

export interface ProjectCardRow {
  project: ProjectSummary;
  /** Frames with a finding nobody has decided yet. */
  toReview: number;
  /** Something can be done with it now. */
  actionable: boolean;
  /** Its frames have not been looked at yet, so it may not be ready to stack after all. */
  checking: boolean;
}

/** An object's projects for its card: what needs you first, finished ones last, the rest as the server orders them. */
export function projectCardRows(
  projects: readonly ProjectSummary[],
  /** Frames left to decide, or null until that is known. */
  toReviewOf: (p: ProjectSummary) => number | null,
  canAct: boolean,
): ProjectCardRow[] {
  const rows = projects.map(project => {
    const known = project.status === 'finished' || !canAct ? 0 : toReviewOf(project);
    const toReview = known ?? 0;
    const checking = known === null && project.status === 'ready';
    return { project, toReview, checking, actionable: canAct && !checking && (toReview > 0 || project.status === 'ready') };
  });
  const rank = (r: ProjectCardRow) => (r.actionable ? 0 : r.project.status === 'finished' ? 2 : 1);
  return rows.sort((a, b) => rank(a) - rank(b));
}
