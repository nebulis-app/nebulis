import { describe, it, expect } from 'vitest';
import {
  stepReducer,
  initialStepState,
  TOTAL_STEPS,
  STEP,
  type StepState,
} from '../../src/components/onboarding/stepReducer';

describe('stepReducer', () => {
  describe('BEGIN_FORWARD', () => {
    it('arms a forward transition from a non-transitioning state', () => {
      const next = stepReducer(initialStepState, { type: 'BEGIN_FORWARD' });
      expect(next).toEqual({ step: 1, pendingDir: 1, transitioning: true });
    });

    it('is a no-op when already at the last step', () => {
      const last: StepState = { step: TOTAL_STEPS, pendingDir: 0, transitioning: false };
      expect(stepReducer(last, { type: 'BEGIN_FORWARD' })).toBe(last);
    });

    it('is a no-op while a transition is already in flight', () => {
      const mid: StepState = { step: 2, pendingDir: 1, transitioning: true };
      expect(stepReducer(mid, { type: 'BEGIN_FORWARD' })).toBe(mid);
    });
  });

  describe('BEGIN_BACK', () => {
    it('arms a backward transition when not on step 1', () => {
      const s: StepState = { step: 3, pendingDir: 0, transitioning: false };
      const next = stepReducer(s, { type: 'BEGIN_BACK' });
      expect(next).toEqual({ step: 3, pendingDir: -1, transitioning: true });
    });

    it('is a no-op on step 1', () => {
      expect(stepReducer(initialStepState, { type: 'BEGIN_BACK' })).toBe(initialStepState);
    });

    it('is a no-op while a transition is already in flight', () => {
      const mid: StepState = { step: 2, pendingDir: -1, transitioning: true };
      expect(stepReducer(mid, { type: 'BEGIN_BACK' })).toBe(mid);
    });
  });

  describe('COMMIT', () => {
    it('advances the step in the pending direction and clears the transition', () => {
      const armed: StepState = { step: 1, pendingDir: 1, transitioning: true };
      expect(stepReducer(armed, { type: 'COMMIT' })).toEqual({
        step: 2,
        pendingDir: 0,
        transitioning: false,
      });
    });

    it('rewinds the step when pendingDir is -1', () => {
      const armed: StepState = { step: 3, pendingDir: -1, transitioning: true };
      expect(stepReducer(armed, { type: 'COMMIT' })).toEqual({
        step: 2,
        pendingDir: 0,
        transitioning: false,
      });
    });

    it('clamps to TOTAL_STEPS rather than overflowing', () => {
      const armed: StepState = { step: TOTAL_STEPS, pendingDir: 1, transitioning: true };
      const next = stepReducer(armed, { type: 'COMMIT' });
      expect(next.step).toBe(TOTAL_STEPS);
    });

    it('clamps to 1 rather than underflowing', () => {
      const armed: StepState = { step: 1, pendingDir: -1, transitioning: true };
      const next = stepReducer(armed, { type: 'COMMIT' });
      expect(next.step).toBe(1);
    });

    it('is a no-op when not transitioning', () => {
      expect(stepReducer(initialStepState, { type: 'COMMIT' })).toBe(initialStepState);
    });
  });

  describe('BEGIN_GOTO', () => {
    const review: StepState = { step: STEP.review, pendingDir: 0, transitioning: false };

    it('lands on the chosen earlier step after the fade, not one step back', () => {
      const armed = stepReducer(review, { type: 'BEGIN_GOTO', to: STEP.storage });
      expect(armed.transitioning).toBe(true);
      expect(stepReducer(armed, { type: 'COMMIT' })).toEqual({ step: 2, pendingDir: 0, transitioning: false });
    });

    it('never jumps forward or to the current step, so a step cannot be skipped', () => {
      const mid: StepState = { step: STEP.telescope, pendingDir: 0, transitioning: false };
      expect(stepReducer(mid, { type: 'BEGIN_GOTO', to: STEP.review })).toBe(mid);
      expect(stepReducer(mid, { type: 'BEGIN_GOTO', to: STEP.telescope })).toBe(mid);
    });

    it('is a no-op while a transition is in flight', () => {
      const busy: StepState = { step: 5, pendingDir: 1, transitioning: true };
      expect(stepReducer(busy, { type: 'BEGIN_GOTO', to: STEP.account })).toBe(busy);
    });

    it('a later plain COMMIT does not reuse an old target', () => {
      const armed = stepReducer(review, { type: 'BEGIN_GOTO', to: STEP.account });
      const landed = stepReducer(armed, { type: 'COMMIT' });
      const back = stepReducer(stepReducer(landed, { type: 'BEGIN_FORWARD' }), { type: 'COMMIT' });
      expect(back.step).toBe(2);
    });
  });

  describe('full forward / back walk', () => {
    function go(state: StepState, type: 'BEGIN_FORWARD' | 'BEGIN_BACK'): StepState {
      const armed = stepReducer(state, { type });
      return stepReducer(armed, { type: 'COMMIT' });
    }

    it('walks 1 → 2 → 3 → 4 → 5 → 6 → 6 (clamped)', () => {
      let s = initialStepState;
      for (const expected of [2, 3, 4, 5, 6, 6]) {
        s = go(s, 'BEGIN_FORWARD');
        expect(s.step).toBe(expected); // the last is a no-op at the end
      }
    });

    it('walks back 6 → 5 → 4 → 3 → 2 → 1 → 1 (clamped)', () => {
      let s: StepState = { step: 6, pendingDir: 0, transitioning: false };
      for (const expected of [5, 4, 3, 2, 1, 1]) {
        s = go(s, 'BEGIN_BACK');
        expect(s.step).toBe(expected);
      }
    });

    it('puts the location step between storage and the telescope', () => {
      expect(STEP.location).toBe(STEP.storage + 1);
      expect(STEP.telescope).toBe(STEP.location + 1);
      expect(TOTAL_STEPS).toBe(Object.keys(STEP).length);
    });
  });
});
