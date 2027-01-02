import { describe, it, expect } from 'vitest';
import { moveBlock, resizeBlock } from '../../src/components/planner/blockTimes';

const at = (hhmm: string) => new Date(`2026-01-01T${hhmm}:00Z`);
const night = { start: at('01:00'), end: at('09:00') };
const block = { start: at('03:00'), end: at('04:00') };

describe('moving a planner block', () => {
  it('keeps its length', () => {
    expect(moveBlock(block, 10, night)).toEqual({ start: at('03:10'), end: at('04:10') });
  });
  it('stops at either end of the night', () => {
    expect(moveBlock(block, -600, night)).toEqual({ start: at('01:00'), end: at('02:00') });
    expect(moveBlock(block, 600, night)).toEqual({ start: at('08:00'), end: at('09:00') });
  });
  it('says nothing changes when it is already at the end', () => {
    expect(moveBlock({ start: at('08:00'), end: at('09:00') }, 10, night)).toBeNull();
  });
});

describe('resizing a planner block', () => {
  it('moves only the edge asked for, within the night', () => {
    expect(resizeBlock(block, 'end', 10, night)).toEqual({ start: at('03:00'), end: at('04:10') });
    expect(resizeBlock(block, 'start', -600, night)).toEqual({ start: at('01:00'), end: at('04:00') });
  });
  it('refuses a block shorter than the minimum', () => {
    expect(resizeBlock({ start: at('03:00'), end: at('03:20') }, 'end', -10, night)).toBeNull();
  });
});
