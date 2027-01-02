/**
 * One target's night on the same clock as the schedule: the dark window as a track, the stretch the target is above
 * the site's floor filled in, and a tick where it is highest. It is what lets two rows be compared without opening
 * either of them. Decorative: the row's own text already carries the peak, and the tooltip spells the window out.
 */
import { memo } from 'react';

interface TargetNightBarProps {
  nightStart: Date;
  nightEnd: Date;
  risesAt: string | null;
  setsAt: string | null;
  peakAt: string | null;
  /** The time: the part of the bar that is over loses its color. */
  nowMs: number;
  isDark: boolean;
  title?: string;
}

/** A moment as a 0-1 position across the night, or null when it has no time or the night has no length. */
function place(iso: string | null, start: number, span: number): number | null {
  if (!iso || span <= 0) return null;
  const ms = new Date(iso).getTime();
  if (Number.isNaN(ms)) return null;
  return Math.max(0, Math.min(1, (ms - start) / span));
}

export const TargetNightBar = memo(function TargetNightBar({ nightStart, nightEnd, risesAt, setsAt, peakAt, nowMs, isDark, title }: TargetNightBarProps) {
  const start = nightStart.getTime();
  const span = nightEnd.getTime() - start;
  const from = place(risesAt, start, span) ?? 0;
  const to = place(setsAt, start, span) ?? 1;
  const peak = place(peakAt, start, span);
  const past = Math.max(0, Math.min(1, (nowMs - start) / span));
  const over = past < 1 ? Math.min(to, past) : 0;
  if (span <= 0 || to <= from) return null;
  return (
    <div className="relative mt-1 h-1.5 w-full" title={title} aria-hidden="true" data-night-bar>
      <div className={`absolute inset-x-0 top-0.5 h-0.5 rounded-full ${isDark ? 'bg-slate-700/70' : 'bg-slate-200'}`} />
      <div
        className={`absolute top-0 h-1.5 rounded-full ${isDark ? 'bg-emerald-500/70' : 'bg-emerald-600/70'}`}
        style={{ left: `${from * 100}%`, width: `${Math.max(0.02, to - from) * 100}%` }}
      />
      {over > from && (
        <div
          className={`absolute top-0 h-1.5 rounded-l-full ${isDark ? 'bg-slate-600' : 'bg-slate-300'}`}
          style={{ left: `${from * 100}%`, width: `${(over - from) * 100}%` }}
          data-night-bar-past
        />
      )}
      {peak != null && (
        <div
          className={`absolute -top-0.5 h-2.5 w-px ${isDark ? 'bg-slate-100' : 'bg-slate-800'}`}
          style={{ left: `${peak * 100}%` }}
        />
      )}
    </div>
  );
});
