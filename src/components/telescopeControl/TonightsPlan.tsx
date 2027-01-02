import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, CircleDot, Clock, Send, Square, SkipForward } from 'lucide-react';
import { useState, type ReactNode } from 'react';
import { getTelescopePlan, stopTelescopePlan, type TelescopePlanTargetView } from '../../lib/api/planRun';
import { getFocusGuard } from '../../lib/api/seestarControl';
import { FOCUS_GUARD_KEY, FocusGuardStatus } from './FocusGuardStatus';
import { DewHeaterStatus } from './DewHeaterStatus';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { buttonClasses } from './styles';
import { RunPlanModal } from '../planner/RunPlanModal';
import { useTonightsBlocks } from '../../hooks/useTonightsBlocks';
import { QueryFailure } from '../ui/QueryFailure';
import { planProgress } from '../../lib/planProgress';
import { formatHm } from '../../lib/timeFormat';
import type { PlannedSession } from '../../lib/api/plannedSessions';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';
import { formatClock } from '../../lib/formatLocale';

/** A minute count after the telescope's midnight as a clock time. Past 1440 is after midnight, so it wraps. */
const clockTime = (minute: number): string =>
  formatClock(new Date(2000, 0, 1, Math.floor(minute / 60) % 24, minute % 60));

function formatSeconds(seconds: number): string {
  const minutes = Math.round(seconds / 60);
  return minutes >= 60 ? `${Math.floor(minutes / 60)}h ${String(minutes % 60).padStart(2, '0')}m` : `${minutes}m`;
}

const STATUS_ICON = { done: Check, now: CircleDot, next: Clock, skipped: SkipForward } as const;

interface Props {
  isDark: boolean;
  isAdmin: boolean;
  /** Which telescope, to ask it about a plan it runs by itself. */
  telescopeId: string;
  /** The telescope's own plan can only be read with the Seestar app key. */
  keyPresent: boolean;
}

/**
 * The plan the telescope runs by itself: its own target list and a Stop. Plans are sent from the Planner, and this is the only plan
 * the control page shows.
 */
export function TonightsPlan({ isDark, isAdmin, telescopeId, keyPresent }: Props) {
  const { t } = useTranslation(['settings', 'planner']);
  const queryClient = useQueryClient();
  const firmware = useQuery({
    queryKey: ['telescope-plan', telescopeId],
    queryFn: () => getTelescopePlan(telescopeId),
    enabled: keyPresent,
    refetchInterval: 10_000,
    retry: false,
  });
  // While the guard has the plan stopped to refocus, the telescope holds no working plan; the card keeps showing it so it does not read as gone.
  const streaming = useStreamLive(telescopeId);
  const guard = useQuery({ queryKey: FOCUS_GUARD_KEY(telescopeId), queryFn: () => getFocusGuard(telescopeId), enabled: keyPresent, refetchInterval: streaming ? STREAM_SAFETY_POLL_MS : 4000, retry: false });
  const guardBusy = guard.data?.enabled === true && guard.data.mode === 'plan' && (guard.data.phase === 'refocusing' || guard.data.phase === 'waiting');
  // Tonight's blocks, to show and to send while the telescope runs nothing.
  const tonight = useTonightsBlocks(keyPresent);
  const [sending, setSending] = useState(false);
  const stopFirmware = useMutation({
    mutationFn: () => stopTelescopePlan(telescopeId),
    onSuccess: () => { void queryClient.invalidateQueries({ queryKey: ['telescope-plan', telescopeId] }); },
  });

  if (!keyPresent) {
    return (
      <div className="space-y-3 p-4 text-sm">
        <p className="font-display text-[0.875rem] font-semibold">{t('telescopeControl.mission.plan.noneTitle')}</p>
        <p className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('telescopeControl.mission.method.needsKey')}</p>
      </div>
    );
  }

  // Outside the branches below: the card changes as soon as the telescope takes the plan, and a dialog inside one of them was
  // destroyed before it could say the plan was sent, then rebuilt when the plan ended.
  const withDialog = (body: ReactNode) => (
    <>
      {body}
      {sending && <RunPlanModal isDark={isDark} isAdmin={isAdmin} sessions={tonight.blocks} timeZone={tonight.timeZone} telescopeId={telescopeId} onClose={() => setSending(false)} />}
    </>
  );

  if (firmware.data?.state === 'working' || (guardBusy && firmware.data?.view)) {
    const view = firmware.data.view;
    const progress = planProgress(view);
    return withDialog(
      <div className="space-y-2 p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="font-display text-[0.875rem] font-semibold">{t('telescopeControl.mission.plan.telescopeRunning')}</span>
          <span className="rounded-full bg-accent-500/15 px-2 py-0.5 text-xs font-semibold text-accent-500">{t('planRun.bar.state.running', { ns: 'planner' })}</span>
        </div>
        {progress && (
          <p className="flex flex-wrap items-baseline gap-x-3 text-xs">
            <span className="font-semibold">{t('telescopeControl.mission.plan.progress', { current: progress.current, total: progress.total })}</span>
            {progress.next && (
              <span className="opacity-70">
                {progress.next.startMinute === null
                  ? t('telescopeControl.mission.plan.nextUpNoTime', { name: progress.next.name })
                  : t('telescopeControl.mission.plan.nextUp', { name: progress.next.name, time: clockTime(progress.next.startMinute) })}
              </span>
            )}
          </p>
        )}
        <ol className="space-y-2">
          {view?.targets.map(target => <PlanRow key={`${target.name}-${target.index}`} target={target} isDark={isDark} />)}
        </ol>
        {isAdmin && (
          <button type="button" disabled={stopFirmware.isPending} className={buttonClasses(isDark, 'dangerOutline')} onClick={() => stopFirmware.mutate()}>
            <Square className="h-4 w-4" aria-hidden="true" />{t('planRun.bar.stop', { ns: 'planner' })}
          </button>
        )}
        <FocusGuardStatus isDark={isDark} id={telescopeId} isAdmin={isAdmin} stacking statusOnly />
        <DewHeaterStatus isDark={isDark} id={telescopeId} isAdmin={isAdmin} running statusOnly />
        {stopFirmware.error instanceof Error && <p role="alert" className="text-sm text-red-500">{stopFirmware.error.message}</p>}
      </div>
    );
  }

  if (tonight.blocks.length > 0) {
    return withDialog(
      <div className="space-y-3 p-3 text-sm">
        <div>
          <p className="font-display text-[0.875rem] font-semibold">{t('telescopeControl.mission.plan.readyTitle')}</p>
          <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('telescopeControl.mission.plan.readyBody', { count: tonight.blocks.length })}</p>
        </div>
        <ol className="space-y-1.5">
          {tonight.blocks.map(block => <BlockRow key={block.id} block={block} isDark={isDark} timeZone={tonight.timeZone} readAt={tonight.readAt} />)}
        </ol>
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <button type="button" className={buttonClasses(isDark, 'accent')} onClick={() => setSending(true)}>
              <Send className="h-4 w-4" aria-hidden="true" />{t('telescopeControl.mission.plan.send')}
            </button>
          )}
          <Link to="/planner" className={buttonClasses(isDark)}>{t('telescopeControl.mission.plan.openPlanner')}</Link>
        </div>
        <FocusGuardStatus isDark={isDark} id={telescopeId} isAdmin={isAdmin} stacking={false} statusOnly />
        <DewHeaterStatus isDark={isDark} id={telescopeId} isAdmin={isAdmin} running={false} statusOnly />
        {firmware.error instanceof Error && <p role="alert" className="text-sm text-red-500">{firmware.error.message}</p>}
      </div>
    );
  }

  if (tonight.failed) {
    return withDialog(<div className="p-4"><QueryFailure queries={tonight.queries} /></div>);
  }

  return withDialog(
    <div className="space-y-3 p-4 text-sm">
      <p className="font-display text-[0.875rem] font-semibold">{t('telescopeControl.mission.plan.noneTitle')}</p>
      <p className={isDark ? 'text-slate-400' : 'text-slate-500'}>{t('telescopeControl.mission.plan.noneBody')}</p>
      <Link to="/planner" className={buttonClasses(isDark, 'accent')}>{t('telescopeControl.mission.plan.openPlanner')}</Link>
      <FocusGuardStatus isDark={isDark} id={telescopeId} isAdmin={isAdmin} stacking={false} statusOnly />
      <DewHeaterStatus isDark={isDark} id={telescopeId} isAdmin={isAdmin} running={false} statusOnly />
      {firmware.error instanceof Error && <p role="alert" className="text-sm text-red-500">{firmware.error.message}</p>}
    </div>
  );
}

/** One block of tonight's plan that has not been sent: the object and when. A block that has ended is dimmed, since it will be skipped. */
function BlockRow({ block, isDark, timeZone, readAt }: { block: PlannedSession; isDark: boolean; timeZone: string | undefined; readAt: number }) {
  const { t } = useTranslation('settings');
  // Judged at the time the list was last read (it is read every 30 s), so the row does not depend on the clock.
  const ended = Date.parse(block.endTime) <= readAt;
  const range = t('telescopeControl.mission.plan.range', { from: formatHm(new Date(block.startTime), timeZone), to: formatHm(new Date(block.endTime), timeZone) });
  return (
    <li className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${isDark ? 'border-slate-700 bg-slate-800/60' : 'border-slate-200 bg-slate-50'} ${ended ? 'opacity-60' : ''}`}>
      <img src={getCatalogThumbnailUrl(block.objectId, null, 96, 96)} alt="" loading="lazy" className={`h-9 w-9 shrink-0 rounded-lg object-cover ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
      <span className="min-w-0 flex-1 truncate text-sm font-semibold">{block.objectName}</span>
      <span className="shrink-0 text-xs opacity-70">{range}</span>
    </li>
  );
}

function PlanRow({ target, isDark }: { target: TelescopePlanTargetView; isDark: boolean }) {
  const { t } = useTranslation('settings');
  const p = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.mission.plan.${key}`, values);
  const Icon = STATUS_ICON[target.status];
  const now = target.status === 'now';
  const dim = target.status === 'done' || target.status === 'skipped';
  const slot = target.startMinute !== null && target.durationMinutes !== null
    ? p('range', { from: clockTime(target.startMinute), to: clockTime(target.startMinute + target.durationMinutes) })
    : null;
  const altitude = target.altitudeNow === null
    ? null
    : target.altitudeNow <= 0
      ? p('belowHorizon')
      : p(target.rising ? 'altitudeRising' : 'altitudeSetting', { alt: Math.round(target.altitudeNow) });
  const captured = [
    target.stackedFrames !== null ? p('frames', { count: target.stackedFrames }) : null,
    target.integrationSeconds !== null ? formatSeconds(target.integrationSeconds) : null,
  ].filter(Boolean).join(' · ');
  return (
    <li className={`flex items-center gap-3 rounded-xl border px-3 py-2 ${now ? 'border-accent-500 bg-accent-500/10' : isDark ? 'border-slate-700 bg-slate-800/60' : 'border-slate-200 bg-slate-50'} ${dim ? 'opacity-70' : ''}`}>
      {target.objectId && (
        <img src={getCatalogThumbnailUrl(target.objectId, null, 96, 96)} alt="" loading="lazy" className={`h-11 w-11 shrink-0 rounded-lg object-cover ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
      )}
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="flex items-center justify-between gap-2 text-sm">
          <span className="min-w-0 truncate font-display font-semibold">{target.name}</span>
          <span className={`flex shrink-0 items-center gap-1 text-xs font-medium ${now ? 'text-accent-500' : 'opacity-70'}`}>
            <Icon className="h-3.5 w-3.5" aria-hidden="true" />{p(`status.${target.status}`)}
          </span>
        </p>
        <p className="flex flex-wrap items-baseline gap-x-2 text-xs opacity-70">
          {slot && <span>{slot}</span>}
          {altitude && <span>{altitude}</span>}
          {target.lightPollutionFilter && <span>{p('lpFilter')}</span>}
        </p>
        {captured && <p className="text-xs opacity-70">{captured}</p>}
      </div>
    </li>
  );
}
