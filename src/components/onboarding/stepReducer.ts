import { assertNever } from '../../lib/utils';

export const TOTAL_STEPS = 6;

export type StepNumber = 1 | 2 | 3 | 4 | 5 | 6;

/** The steps by name, in order. The account comes first because nothing else can be saved without it,
 *  and storage comes before the telescope so "Set up later" on the telescope step still leaves the
 *  library location, the one choice best made while the library is empty, already made. The observing
 *  location sits beside it for the same reason: it is saved the moment it is chosen, so "Set up later"
 *  on the telescope step cannot skip it, and everything that needs a sky (forecast, planner) has one. */
export const STEP = { account: 1, storage: 2, location: 3, telescope: 4, import: 5, review: 6 } as const satisfies Record<string, StepNumber>;

function isStepNumber(value: number): value is StepNumber {
  return value === 1 || value === 2 || value === 3 || value === 4 || value === 5 || value === 6;
}

/** Clamp an arbitrary step index into the StepNumber union. Proven at runtime
 *  by isStepNumber rather than asserted, so widening TOTAL_STEPS without
 *  widening StepNumber fails loudly instead of silently lying. */
function toStepNumber(value: number, fallback: StepNumber): StepNumber {
  const clamped = Math.max(1, Math.min(TOTAL_STEPS, Math.round(value)));
  return isStepNumber(clamped) ? clamped : fallback;
}

export interface StepState {
  step: StepNumber;
  pendingDir: 1 | -1 | 0; // direction to apply when transition lands
  transitioning: boolean;
  /** Set by BEGIN_GOTO: the step to land on, instead of stepping by `pendingDir`. */
  target?: StepNumber;
}

type StepAction =
  | { type: 'BEGIN_FORWARD' }
  | { type: 'BEGIN_BACK' }
  /** Jump to an earlier step (an Edit link on the review). Never forward, so a step is not skipped. */
  | { type: 'BEGIN_GOTO'; to: StepNumber }
  | { type: 'COMMIT' };

export const initialStepState: StepState = {
  step: 1,
  pendingDir: 0,
  transitioning: false,
};

export function stepReducer(state: StepState, action: StepAction): StepState {
  switch (action.type) {
    case 'BEGIN_FORWARD': {
      if (state.step >= TOTAL_STEPS || state.transitioning) return state;
      return { ...state, transitioning: true, pendingDir: 1 };
    }
    case 'BEGIN_BACK': {
      if (state.step <= 1 || state.transitioning) return state;
      return { ...state, transitioning: true, pendingDir: -1 };
    }
    case 'BEGIN_GOTO': {
      if (state.transitioning || action.to >= state.step || action.to < 1) return state;
      return { ...state, transitioning: true, pendingDir: -1, target: action.to };
    }
    case 'COMMIT': {
      if (!state.transitioning) return state;
      if (state.target !== undefined) {
        return { step: toStepNumber(state.target, state.step), pendingDir: 0, transitioning: false };
      }
      const next = state.step + state.pendingDir;
      return { step: toStepNumber(next, state.step), pendingDir: 0, transitioning: false };
    }
    default:
      return assertNever(action);
  }
}
