import { describe, it, expect } from 'vitest';
import { scopeStageOf } from '../../src/lib/scopeStage';

const scope = (working: string[], stages: string[] = []) => ({ activity: { working, stages, viewMode: null, viewState: null } });

describe('scopeStageOf', () => {
  it('is null when the telescope reports nothing but a stack', () => {
    expect(scopeStageOf(scope(['View'], ['Stack']))).toBeNull();
    expect(scopeStageOf(null)).toBeNull();
  });
  it('reads autofocus, a go to and a plate solve from the view steps', () => {
    expect(scopeStageOf(scope(['View'], ['AutoFocus']))).toBe('focusing');
    expect(scopeStageOf(scope(['View'], ['AutoGoto']))).toBe('slewing');
    expect(scopeStageOf(scope(['View'], ['PlateSolve']))).toBe('solving');
  });
  it('lets focusing win over a stack that is still listed as working', () => {
    expect(scopeStageOf(scope(['View'], ['Stack', 'AutoFocus']))).toBe('focusing');
  });
  it('works with a telemetry that has no stages field', () => {
    expect(scopeStageOf({ activity: { working: ['AutoFocus'], viewMode: null, viewState: null } })).toBe('focusing');
  });
});
