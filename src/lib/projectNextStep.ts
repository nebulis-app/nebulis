import type { ProjectDetail } from './api/projects';

/** The one thing to do next with a project. The page says it in its header and draws that action in amber. */
export type ProjectNextStep =
  | 'finished'
  | 'noNights'
  | 'needFrames'
  | 'checking'
  | 'review'
  | 'stack'
  | 'process'
  | 'download'
  | 'collecting'
  | 'finish'
  | 'goalMet'
  | 'nothing';

/** The first match wins. */
export function projectNextStep(
  project: Pick<ProjectDetail, 'status' | 'nights' | 'unstackedNights' | 'goal' | 'finalIsCurrent'>,
  state: {
    /** Included nights whose sub-frames are on the server. */
    nightsWithFrames: number;
    /** False until every night's review queue has answered, or the request failed. */
    queueSettled: boolean;
    /** Frames with a finding nobody has decided yet. */
    toDecide: number;
    /** A stack is waiting to be processed. */
    hasStack: boolean;
    /** Nebulis's own processing is offered. Off, a waiting stack is downloaded instead. */
    processing?: boolean;
  },
): ProjectNextStep {
  if (project.status === 'finished') return 'finished';
  if (project.nights.length === 0) return 'noNights';
  if (state.nightsWithFrames === 0) {
    if (project.status === 'pictureReady') return 'finish';
    // The picture is chosen, so what is missing is time on the goal, not frames to replace it.
    return project.finalIsCurrent && project.status === 'collecting' ? 'collecting' : 'needFrames';
  }
  // Stacking is not offered as the next step while frames may still turn out to need a decision.
  if (!state.queueSettled) return 'checking';
  if (state.toDecide > 0) return 'review';
  if (project.unstackedNights > 0) return 'stack';
  if (state.hasStack && !project.finalIsCurrent) return state.processing === false ? 'download' : 'process';
  if (project.goal && project.goal.leftSec > 0) return 'collecting';
  if (project.finalIsCurrent) return 'finish';
  return project.goal ? 'goalMet' : 'nothing';
}
