/**
 * The automatic dew heater on the mission card: a switch to turn the guard on or off for the run that is going, and one line saying what
 * it is doing. A guard on a plan is chosen when the plan is sent, so the plan card shows the line only (`statusOnly`). The numbers it
 * works to are in Setup.
 */
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getDewHeater, setDewHeaterGuard, type DewHeaterState } from '../../lib/api/seestarControl';
import { OptionCheck } from './missionParts';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';

export const DEW_HEATER_KEY = (id: string) => ['seestar-dew-heater', id] as const;

/** The one sentence for what the guard is doing now, or null when there is nothing to say. */
function sentence(g: DewHeaterState, f: (key: string, values?: Record<string, unknown>) => string): string | null {
  if (g.warning) return f(`warning.${g.warning}`);
  if (g.phase === 'manual') return f('status.manual');
  if (g.phase === 'alreadyOn') return f('status.alreadyOn');
  if (g.phase !== 'watching' || g.marginC === null) return null;
  const margin = g.marginC.toFixed(1);
  if (g.heaterOn && g.ownedByGuard && g.powerPercent !== null) {
    const reason = g.reason === 'margin' || g.reason === 'humidity' || g.reason === 'lookAhead' ? g.reason : 'hold';
    return f(`status.heating.${reason}`, { power: g.powerPercent, margin });
  }
  return f('status.off', { margin });
}

export function DewHeaterStatus({ isDark, id, isAdmin, running, statusOnly = false }: { isDark: boolean; id: string; isAdmin: boolean; running: boolean; statusOnly?: boolean }) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const f = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.native.dewHeater.${key}`, values);
  const streaming = useStreamLive(id);
  const guard = useQuery({ queryKey: DEW_HEATER_KEY(id), queryFn: () => getDewHeater(id), refetchInterval: streaming ? STREAM_SAFETY_POLL_MS : 4000, retry: false });
  const toggle = useMutation({
    mutationFn: (enabled: boolean) => setDewHeaterGuard(id, enabled),
    onSuccess: next => queryClient.setQueryData(DEW_HEATER_KEY(id), next),
  });
  const g = guard.data;
  if (!g) return null;
  const onPlan = g.mode === 'plan' && g.enabled;
  if (statusOnly !== onPlan) return null;
  // Off and nothing running: nothing to show.
  if (!statusOnly && !g.enabled && !running) return null;
  const line = g.enabled ? sentence(g, f) : null;
  const trouble = g.warning !== null;
  const error = toggle.error instanceof Error ? toggle.error.message : null;
  return (
    <div className="space-y-1">
      {!statusOnly && (
        <OptionCheck
          isDark={isDark}
          label={f('label')}
          hint={f('hint')}
          checked={g.enabled}
          disabled={!isAdmin || toggle.isPending || !running}
          onChange={() => toggle.mutate(!g.enabled)}
        />
      )}
      {line && (
        <p
          role={trouble ? 'alert' : undefined}
          className={`text-xs ${trouble ? `rounded-lg bg-amber-500/15 px-2.5 py-1.5 ${isDark ? 'text-amber-400' : 'text-amber-600'}` : isDark ? 'text-slate-300' : 'text-slate-600'}`}
        >
          {line}
        </p>
      )}
      {error && <p role="alert" className="text-xs text-red-500">{error}</p>}
    </div>
  );
}
