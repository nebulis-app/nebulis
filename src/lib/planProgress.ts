import type { TelescopePlanView } from './api/planRun';

/**
 * Where a running plan is: which target of how many, and what comes next. Skipped targets are not counted. Null when no target is working
 * (between targets, or a plan that has not started), so the page says nothing rather than a wrong number.
 */
export function planProgress(view: Pick<TelescopePlanView, 'targets'> | null | undefined): {
  current: number;
  total: number;
  next: { name: string; startMinute: number | null } | null;
} | null {
  if (!view) return null;
  const counted = view.targets.filter(t => t.status !== 'skipped');
  const at = counted.findIndex(t => t.status === 'now');
  if (at < 0) return null;
  const next = counted.slice(at + 1).find(t => t.status === 'next') ?? null;
  return { current: at + 1, total: counted.length, next: next ? { name: next.name, startMinute: next.startMinute } : null };
}
