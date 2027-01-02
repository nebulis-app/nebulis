import { describe, expect, it } from 'vitest';
import { projectNextStep } from '../../src/lib/projectNextStep';

const project = { status: 'ready' as const, nights: ['2026-10-09'], unstackedNights: 0, goal: null, finalIsCurrent: false };
const state = { nightsWithFrames: 1, queueSettled: true, toDecide: 0, hasStack: false };
const goal = (leftSec: number) => ({ goalSec: 3600, doneSec: 3600 - leftSec, leftSec });

describe('projectNextStep', () => {
  it('puts review before stacking, stacking before processing, and processing before the goal', () => {
    const busy = { ...project, unstackedNights: 1, goal: goal(600) };
    expect(projectNextStep(busy, { ...state, toDecide: 14, hasStack: true })).toBe('review');
    expect(projectNextStep(busy, { ...state, hasStack: true })).toBe('stack');
    expect(projectNextStep({ ...busy, unstackedNights: 0 }, { ...state, hasStack: true })).toBe('process');
    expect(projectNextStep({ ...busy, unstackedNights: 0 }, state)).toBe('collecting');
  });

  it('says the goal is met, or that there is nothing to do', () => {
    expect(projectNextStep({ ...project, goal: goal(0) }, state)).toBe('goalMet');
    expect(projectNextStep(project, state)).toBe('nothing');
  });

  it('waits for the review queue before naming a step that depends on it', () => {
    expect(projectNextStep({ ...project, unstackedNights: 1 }, { ...state, queueSettled: false })).toBe('checking');
  });

  it('offers to finish once the final picture is current, after anything still to do', () => {
    const done = { ...project, status: 'pictureReady' as const, finalIsCurrent: true };
    const withStack = { ...state, hasStack: true };
    expect(projectNextStep(done, withStack)).toBe('finish');
    expect(projectNextStep({ ...done, goal: goal(0) }, withStack)).toBe('finish');
    expect(projectNextStep(done, { ...state, nightsWithFrames: 0 })).toBe('finish');
    expect(projectNextStep(done, { ...withStack, toDecide: 2 })).toBe('review');
    expect(projectNextStep({ ...done, status: 'ready', unstackedNights: 1 }, withStack)).toBe('stack');
    expect(projectNextStep({ ...done, status: 'collecting', goal: goal(600) }, withStack)).toBe('collecting');
    expect(projectNextStep({ ...done, status: 'stacked', finalIsCurrent: false }, withStack)).toBe('process');
  });

  it('does not ask for frames to replace a chosen picture, whatever the goal still needs', () => {
    const short = { ...project, status: 'collecting' as const, finalIsCurrent: true, goal: goal(600) };
    expect(projectNextStep(short, { ...state, nightsWithFrames: 0 })).toBe('collecting');
    expect(projectNextStep({ ...short, finalIsCurrent: false }, { ...state, nightsWithFrames: 0 })).toBe('needFrames');
  });

  it('asks for nights, then for their frames, and leaves a finished project alone', () => {
    expect(projectNextStep({ ...project, nights: [] }, state)).toBe('noNights');
    expect(projectNextStep(project, { ...state, nightsWithFrames: 0 })).toBe('needFrames');
    expect(projectNextStep({ ...project, status: 'finished' }, { ...state, toDecide: 3 })).toBe('finished');
  });
});
