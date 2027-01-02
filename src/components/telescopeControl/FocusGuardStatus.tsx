/**
 * The focus guard on the mission card: a switch to turn it on or off for the run that is going, and a line saying what it is doing.
 * It shows as long as a guard is attached, even after it has stopped the stack to refocus, so the card never says "Stopped" with no
 * explanation. The numbers it works to are in Setup.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getFocusGuard, setFocusGuard, type FocusGuardState } from '../../lib/api/seestarControl';
import { OptionCheck } from './missionParts';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';
import { useControlClock } from '../../hooks/useControlClock';

export const FOCUS_GUARD_KEY = (id: string) => ['seestar-focus-guard', id] as const;


/** The one sentence for what the guard is doing now, or null when there is nothing to say. */
function sentence(g: FocusGuardState, f: (key: string, values?: Record<string, unknown>) => string, time: (iso: string | null) => string): string | null {
  if (g.phase === 'refocusing') return f('status.refocusing', { attempt: g.attempt });
  if (g.phase === 'waiting') return f('status.waiting', { time: time(g.nextAttemptAt) });
  if (g.phase === 'stopped' && g.stoppedReason) {
    // A plan that would not stop or start again is worded as a plan: it is sent again from the Planner, not started from this card.
    const plan = g.mode === 'plan' && (g.stoppedReason === 'restartFailed' || g.stoppedReason === 'stopFailed');
    return f(g.resumed ? `resumed.${g.stoppedReason}` : plan ? `planStopped.${g.stoppedReason}` : `stopped.${g.stoppedReason}`, { count: g.refocusCount });
  }
  if (g.warning) return f(`warning.${g.warning}`);
  if (g.phase === 'collecting') return f('status.collecting', { have: g.frames.have, need: g.frames.need });
  if (g.phase === 'watching' && g.cloudy) return f('status.cloudy');
  if (g.phase === 'watching' && g.hold) return f(`status.${g.hold}`, { recent: g.recentFwhm, baseline: g.baselineFwhm });
  if (g.phase === 'watching' && g.recentFwhm !== null && g.baselineFwhm !== null) return f('status.watching', { recent: g.recentFwhm, baseline: g.baselineFwhm });
  return null;
}

/**
 * [statusOnly] is the plan card's use of it: a guard on a plan is chosen when the plan is sent, so there is no switch, only what it is doing.
 * Without it this is the mission card's switch for a run, and a guard watching a plan is not shown there.
 */
export function FocusGuardStatus({ isDark, id, isAdmin, stacking, statusOnly = false }: { isDark: boolean; id: string; isAdmin: boolean; stacking: boolean; statusOnly?: boolean }) {
  const { clock } = useControlClock();
  const time = (iso: string | null): string => (iso ? clock(new Date(iso)) : '');
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const f = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.native.focusGuard.${key}`, values);
  const streaming = useStreamLive(id);
  const guard = useQuery({ queryKey: FOCUS_GUARD_KEY(id), queryFn: () => getFocusGuard(id), refetchInterval: streaming ? STREAM_SAFETY_POLL_MS : 4000, retry: false });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setFocusGuard(id, enabled),
    onSuccess: next => queryClient.setQueryData(FOCUS_GUARD_KEY(id), next),
  });
  const g = guard.data;
  if (!g) return null;
  const onPlan = g.mode === 'plan' && g.enabled;
  if (statusOnly !== onPlan) return null;
  // Off and idle with no stack to watch: nothing to show.
  if (!statusOnly && !g.enabled && !stacking) return null;
  const line = g.enabled ? sentence(g, f, time) : null;
  const busy = g.phase === 'refocusing' || g.phase === 'waiting';
  const stoppedAfterFailure = (g.phase === 'stopped' && g.stoppedReason !== null && g.stoppedReason !== 'maxRefocuses') || g.warning !== null;
  const error = toggle.error instanceof Error ? toggle.error.message : null;
  return (
    <div className="space-y-1">
      {!statusOnly && (
        <OptionCheck
          isDark={isDark}
          label={f('label')}
          hint={f('hint')}
          checked={g.enabled}
          disabled={!isAdmin || toggle.isPending || busy || !stacking}
          onChange={() => toggle.mutate(!g.enabled)}
        />
      )}
      {line && (
        <p
          role={stoppedAfterFailure ? 'alert' : undefined}
          className={`text-xs ${stoppedAfterFailure ? `rounded-lg bg-amber-500/15 px-2.5 py-1.5 ${isDark ? 'text-amber-400' : 'text-amber-600'}` : isDark ? 'text-slate-300' : 'text-slate-600'}`}
        >
          {line}
        </p>
      )}
      {g.enabled && g.refocusCount > 0 && g.lastRefocusAt && (
        <p className="text-xs opacity-70">{f('refocused', { count: g.refocusCount, time: time(g.lastRefocusAt), percent: g.lastRefocusPercent ?? 0 })}</p>
      )}
      {g.enabled && g.lastRefocusHelped === false && <p role="alert" className={`text-xs ${isDark ? 'text-amber-400' : 'text-amber-600'}`}>{f('notHelped')}</p>}
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
