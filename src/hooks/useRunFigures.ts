import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getPlannerCurve } from '../lib/api/planner';
import type { ScopeTelemetry } from '../lib/api/seestarScope';
import { BEST_NOW_MIN_ALT } from '../lib/bestNow';
import { formatDuration } from '../lib/captureMetrics';
import { batteryVerdict, dropShare, goalProgress, runEndsAt } from '../lib/runFigures';
import { targetWindow } from '../lib/sessionForecast';
import { useIntegrationProgress } from './useIntegrationProgress';

export interface RunFigure {
  label: string;
  value: string;
  tone?: string;
  /** A sentence for the tooltip. */
  hint?: string;
  /** 0 to 1: a small bar under the value. */
  bar?: number;
}

/**
 * The figures of a run beyond the frame count (see `lib/runFigures.ts`), worded for the session card. Empty while nothing is being imaged,
 * and each one is left out when it cannot be said (too few frames for a rate, no goal set, a battery that is charging or not yet read).
 */
export function useRunFigures(input: {
  active: boolean;
  objectId: string | null;
  telemetry: ScopeTelemetry | null;
  /** Frames from the run's own counters when the telescope's report has none. */
  fallback: { stacked: number | null; dropped: number | null } | null;
  timeZone?: string;
}): RunFigure[] {
  const { t } = useTranslation('settings');
  const { active, objectId, telemetry, fallback, timeZone } = input;
  const progressFor = useIntegrationProgress();
  const curve = useQuery({
    queryKey: ['control-curve', objectId],
    queryFn: () => getPlannerCurve(objectId ?? ''),
    enabled: active && objectId !== null,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const readAt = telemetry ? Date.parse(telemetry.readAt) : curve.dataUpdatedAt;
  const curvePoints = useMemo(() => (Array.isArray(curve.data?.curve) ? curve.data.curve : []), [curve.data]);
  const nightEnd = curve.data?.nightEnd ? Date.parse(curve.data.nightEnd) : NaN;

  return useMemo(() => {
    if (!active) return [];
    const f = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.target.figures.${key}`, values);
    const out: RunFigure[] = [];

    const stack = telemetry?.activity.stack ?? null;
    const drops = dropShare(stack?.stackedFrames ?? fallback?.stacked ?? null, stack?.droppedFrames ?? fallback?.dropped ?? null);
    if (drops) {
      out.push({
        label: f('dropped'),
        value: f('droppedValue', { percent: drops.percent }),
        tone: drops.tone === 'bad' ? 'text-red-500' : drops.tone === 'watch' ? 'text-amber-500' : undefined,
        hint: f('droppedHint'),
      });
    }

    const window = readAt > 0 ? targetWindow(curvePoints, readAt, BEST_NOW_MIN_ALT) : null;
    const endsAt = runEndsAt(window?.dropsAt ?? null, Number.isFinite(nightEnd) ? nightEnd : null);
    if (telemetry && readAt > 0) {
      const verdict = batteryVerdict({ charging: telemetry.power.charging, minutesLeft: telemetry.power.minutesLeft ?? null, readAtMs: readAt, endsAtMs: endsAt });
      const clock = (ms: number) => {
        try { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit', timeZone }); } catch { return new Date(ms).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }); }
      };
      if (verdict.kind === 'charging') out.push({ label: f('battery'), value: f('batteryCharging') });
      else if (verdict.kind === 'outlasts' && telemetry.power.batteryPercent !== null) out.push({ label: f('battery'), value: f('batteryPercent', { percent: Math.round(telemetry.power.batteryPercent) }) });
      else if (verdict.kind === 'short') {
        out.push({ label: f('battery'), value: f('batteryShort', { time: clock(verdict.at) }), tone: 'text-red-500', hint: f('batteryShortHint', { minutes: verdict.shortMin }) });
      }
    }

    const goal = objectId ? goalProgress(progressFor(objectId)?.filters) : null;
    if (goal) out.push({ label: f('goal'), value: f('goalValue', { done: formatDuration(goal.doneSec), goal: formatDuration(goal.goalSec) }), bar: goal.fraction });
    return out;
  }, [active, t, telemetry, fallback, readAt, curvePoints, nightEnd, timeZone, objectId, progressFor]);
}
