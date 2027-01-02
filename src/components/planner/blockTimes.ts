/** The rules for changing a scheduled block's time, shared by dragging, resizing and the details dialog's buttons. */
import { clampTime, minutesBetween, MIN_BLOCK_MINUTES } from './scheduleGeometry';

export type Span = { start: Date; end: Date };

const unlessSameOrTooShort = (before: Span, after: Span): Span | null =>
  minutesBetween(after.start, after.end) < MIN_BLOCK_MINUTES
  || (after.start.getTime() === before.start.getTime() && after.end.getTime() === before.end.getTime())
    ? null
    : after;

/** The block moved by `deltaMin`, as long as it was and inside the night. Null when nothing would change. */
export function moveBlock(block: Span, deltaMin: number, night: Span): Span | null {
  const length = block.end.getTime() - block.start.getTime();
  const start = Math.max(night.start.getTime(), Math.min(night.end.getTime() - length, block.start.getTime() + deltaMin * 60_000));
  return unlessSameOrTooShort(block, { start: new Date(start), end: new Date(start + length) });
}

/** One edge moved by `deltaMin`, inside the night. Null when nothing would change or the block would be too short. */
export function resizeBlock(block: Span, edge: 'start' | 'end', deltaMin: number, night: Span): Span | null {
  const moved = clampTime(new Date(block[edge].getTime() + deltaMin * 60_000), night.start, night.end);
  return unlessSameOrTooShort(block, { ...block, [edge]: moved });
}
