/**
 * "Plan set on the telescope", on a DWARF's Control page: the shooting schedules stored on the DWARF right now, read from the device
 * (GET dwarf-schedules), with each task's filter, exposure, gain and frame count. One can be loaded back into the planner (Load: it
 * becomes the plan of its night, then the planner opens on that night), and schedules can be deleted, whether Nebulis or the DWARFLAB
 * app made them; one being shot cannot. Both ask first. Deleting one Nebulis sent also removes its blocks that have not started from the
 * planner, unless the user unticks it: left there, they would show as missed nights.
 * The send side is DwarfRunPanel, in Run on telescope. Server side: server/lib/dwarfSchedule/.
 */
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Download, Loader2, RefreshCw, Trash2, XCircle } from 'lucide-react';
import { ApiRequestError } from '../../lib/api/client';
import { formatHm } from '../../lib/timeFormat';
import {
  deleteDwarfDeviceSchedule, listDwarfDeviceSchedules, listDwarfTelescopes, loadDwarfDeviceSchedule,
  type DwarfDeviceSchedule,
} from '../../lib/api/plannedSessions';
import { buttonClasses, panelClasses } from './styles';

/** ScheduleState in server/lib/dwarfSchedule/messages.ts. */
const SHOOTING = 2;

interface Props {
  isDark: boolean;
  isAdmin: boolean;
  telescopeId: string;
  timeZone: string | undefined;
}

export function DwarfSchedulePanel({ isDark, isAdmin, telescopeId, timeZone }: Props) {
  const { t, i18n } = useTranslation('planner');
  const navigate = useNavigate();
  const queryClient = useQueryClient();

  const telescopesQuery = useQuery({ queryKey: ['dwarf-telescopes'], queryFn: listDwarfTelescopes });
  const telescope = (telescopesQuery.data ?? []).find(s => s.id === telescopeId) ?? null;
  const name = telescope?.name ?? '';

  // Reading the device is admin only, like every DWARF schedule route.
  const schedulesQuery = useQuery({
    queryKey: ['dwarf-device-schedules', telescopeId],
    queryFn: () => listDwarfDeviceSchedules(telescopeId),
    enabled: isAdmin && Boolean(telescope?.host),
    retry: false,
    staleTime: 0,
  });
  const schedules = useMemo(
    () => [...(schedulesQuery.data ?? [])].sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [schedulesQuery.data],
  );

  // Every schedule is ticked unless the user unticks it. Delete acts on the ticked ones except one being shot; Load on the ticked one,
  // when only one is.
  const [unticked, setUnticked] = useState<Set<string>>(() => new Set());
  const ticked = schedules.filter(s => !unticked.has(s.scheduleId));
  const selected = ticked.filter(s => s.state !== SHOOTING);
  const toLoad = ticked.length === 1 ? ticked[0] : null;
  const toggle = (id: string) => setUnticked(prev => {
    const next = new Set(prev);
    if (next.has(id)) next.delete(id); else next.add(id);
    return next;
  });

  const [confirming, setConfirming] = useState<'delete' | 'load' | null>(null);
  const [deleted, setDeleted] = useState<{ count: number; blocks: number } | null>(null);
  const [removeBlocks, setRemoveBlocks] = useState(true);
  // Only a schedule sent from Nebulis has blocks in the planner.
  const offerRemoveBlocks = selected.some(s => s.fromNebulis);

  const errorText = (err: unknown): string => {
    if (err instanceof ApiRequestError) {
      if (err.code === 'DWARF_OCCUPIED') return t('dwarfExport.occupied', { name });
      if (err.code === 'DWARF_UNREACHABLE' || err.code === 'DWARF_TIMEOUT') return t('dwarfExport.connectionError', { name });
      const code = /\[(-?\d+)\]$/.exec(err.message)?.[1];
      if (code) return t(`dwarfExport.deviceCode.${code}`, { name, defaultValue: t('dwarfSchedule.deleteRefused', { name, code }) });
    }
    return err instanceof Error ? err.message : String(err);
  };

  const deleteMut = useMutation({
    // One at a time: the DWARF takes one request per connection.
    mutationFn: async (ids: string[]) => {
      let blocks = 0;
      for (const id of ids) blocks += (await deleteDwarfDeviceSchedule(telescopeId, id, removeBlocks)).blocksRemoved;
      return { count: ids.length, blocks };
    },
    onMutate: () => setDeleted(null),
    onSuccess: r => setDeleted(r),
    onSettled: () => {
      setConfirming(null);
      setUnticked(new Set());
      void queryClient.invalidateQueries({ queryKey: ['dwarf-device-schedules', telescopeId] });
      // Deleting removes the blocks, or clears their "sent" mark.
      void queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
      void queryClient.invalidateQueries({ queryKey: ['plan-nights'] });
    },
  });

  const loadMut = useMutation({
    mutationFn: (scheduleId: string) => loadDwarfDeviceSchedule(telescopeId, scheduleId),
    onSuccess: r => {
      void queryClient.invalidateQueries({ queryKey: ['planned-sessions'] });
      navigate('/planner', { state: { focusDate: r.night } });
    },
    onSettled: () => setConfirming(null),
  });

  const onDelete = () => {
    if (confirming !== 'delete') { setConfirming('delete'); setRemoveBlocks(true); setDeleted(null); loadMut.reset(); return; }
    deleteMut.mutate(selected.map(s => s.scheduleId));
  };
  // Loading replaces the night's blocks, so it asks first too.
  const onLoad = () => {
    if (!toLoad) return;
    if (confirming !== 'load') { setConfirming('load'); setDeleted(null); deleteMut.reset(); return; }
    loadMut.mutate(toLoad.scheduleId);
  };

  const fmtTime = (iso: string | null) => (iso ? formatHm(new Date(iso), timeZone) : '—');
  const fmtDay = (iso: string) => {
    const opts: Intl.DateTimeFormatOptions = { weekday: 'short', day: 'numeric', month: 'short' };
    // An unknown zone name makes Intl throw; fall back to the browser's.
    try {
      return new Intl.DateTimeFormat(i18n.language, { ...opts, timeZone }).format(new Date(iso));
    } catch {
      return new Intl.DateTimeFormat(i18n.language, opts).format(new Date(iso));
    }
  };
  const stateLabel = (s: DwarfDeviceSchedule) => t(`dwarfSchedule.state.${s.state}`, { defaultValue: '' });

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const border = isDark ? 'border-slate-800' : 'border-slate-200';
  const value = `rounded-lg border px-2 py-1 text-sm tabular-nums ${isDark ? 'border-slate-800 bg-slate-900/60 text-slate-200' : 'border-slate-200 bg-white text-slate-800'}`;
  const busy = deleteMut.isPending || loadMut.isPending;

  return (
    <section aria-labelledby={`dwarf-schedule-${telescopeId}`} className={panelClasses(isDark)}>
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <h2 id={`dwarf-schedule-${telescopeId}`} className="font-display text-base font-semibold">{t('dwarfSchedule.title')}</h2>
          <p className={`text-xs ${muted}`}>{t('dwarfSchedule.subtitle', { name })}</p>
        </div>
        {isAdmin && telescope?.host && (
          <button
            type="button"
            onClick={() => void schedulesQuery.refetch()}
            disabled={schedulesQuery.isFetching || busy}
            className={buttonClasses(isDark, 'neutral')}
          >
            <RefreshCw className={`h-4 w-4 ${schedulesQuery.isFetching ? 'animate-spin' : ''}`} aria-hidden="true" />
            {t('dwarfSchedule.refresh')}
          </button>
        )}
      </div>

      {telescopesQuery.isPending ? (
        <p className={`text-sm ${muted}`}><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />{t('planRun.loading')}</p>
      ) : !telescope ? (
        <p className="text-sm">{t('planRun.noSeestar')}</p>
      ) : !isAdmin ? (
        <p className={`text-sm ${muted}`}>{t('planRun.adminOnly')}</p>
      ) : !telescope.host ? (
        <p className="text-sm text-amber-500">{t('dwarfExport.noHost')}</p>
      ) : (
        <>
          {schedulesQuery.isLoading && (
            <p className={`text-sm ${muted}`}><Loader2 className="mr-1 inline h-4 w-4 animate-spin" />{t('dwarfSchedule.reading', { name })}</p>
          )}
          {schedulesQuery.isError && (
            <p role="alert" className="flex items-start gap-1 text-sm text-red-500"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{errorText(schedulesQuery.error)}</p>
          )}
          {schedulesQuery.isSuccess && schedules.length === 0 && (
            <p className="text-sm">{t('dwarfSchedule.empty', { name })}</p>
          )}

          {schedules.map(s => {
            const shooting = s.state === SHOOTING;
            const isTicked = !unticked.has(s.scheduleId);
            const label = stateLabel(s);
            return (
              <div key={s.scheduleId} className={`overflow-hidden rounded-xl border ${border}`}>
                <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-3 py-2 ${border} ${isDark ? 'bg-slate-900/50' : 'bg-slate-100'}`}>
                  {schedules.length > 1 && (
                    <input
                      type="checkbox"
                      checked={isTicked}
                      disabled={busy}
                      onChange={() => { toggle(s.scheduleId); setConfirming(null); }}
                      aria-label={t('dwarfSchedule.select', { name: s.name || s.scheduleId })}
                      className="h-4 w-4 accent-red-600"
                    />
                  )}
                  <span className="text-sm font-medium">{s.name || s.scheduleId}</span>
                  <span className={`text-xs tabular-nums ${muted}`}>
                    {s.startTime ? `${fmtDay(s.startTime)} · ${fmtTime(s.startTime)}–${fmtTime(s.endTime)}` : ''}
                  </span>
                  {label && <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] ${shooting ? 'bg-emerald-600/20 text-emerald-500' : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-600'}`}>{label}</span>}
                  {!s.fromNebulis && <span className={`text-xs ${muted}`}>{t('dwarfSchedule.fromApp')}</span>}
                  {s.locked && <span className="text-xs text-amber-500">{t('dwarfSchedule.locked')}</span>}
                </div>
                {s.tasks.length === 0 && <p className={`px-3 py-2.5 text-xs ${muted}`}>{t('dwarfSchedule.noTasks')}</p>}
                {s.tasks.map((task, k) => (
                  <div key={k} className={`flex flex-wrap items-center gap-x-3 gap-y-2 border-b px-3 py-2.5 last:border-b-0 ${border}`}>
                    <div className="min-w-[9rem] flex-1">
                      <div className="text-sm font-medium">{task.name || '—'}</div>
                      <div className={`text-xs tabular-nums ${muted}`}>
                        {fmtTime(task.startTime)}–{fmtTime(task.endTime)}
                        {task.count != null ? ` · ${t('dwarfExport.frames', { count: task.count })}` : ''}
                      </div>
                    </div>
                    {task.filter && (
                      <span className="flex items-center gap-1.5 text-xs">{t('dwarfExport.filter')}<span className={value}>{task.filter}</span></span>
                    )}
                    <span className="flex items-center gap-1.5 text-xs">{t('dwarfExport.exposure')}<span className={value}>{task.exposureSec != null ? `${task.exposureSec} s` : '—'}</span></span>
                    <span className="flex items-center gap-1.5 text-xs">{t('dwarfExport.gain')}<span className={value}>{task.gain ?? '—'}</span></span>
                  </div>
                ))}
                {shooting && <p className="px-3 py-2 text-xs text-amber-500">{t('dwarfSchedule.shootingNoDelete', { name })}</p>}
              </div>
            );
          })}

          <p className={`text-xs ${muted}`}>{t('dwarfSchedule.closeAppHint', { name })}</p>

          {confirming === 'delete' && selected.length > 0 && (
            <div className="space-y-2">
              <p className="flex items-start gap-1 text-sm text-red-500">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {t('dwarfSchedule.confirmDelete', { count: selected.length, name })}
              </p>
              {offerRemoveBlocks && (
                <label className="flex items-start gap-2 text-sm">
                  <input
                    type="checkbox"
                    checked={removeBlocks}
                    disabled={busy}
                    onChange={e => setRemoveBlocks(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 accent-red-600"
                  />
                  <span>
                    {t('dwarfSchedule.removeBlocks')}
                    <span className={`block text-xs ${muted}`}>{t('dwarfSchedule.removeBlocksHint')}</span>
                  </span>
                </label>
              )}
            </div>
          )}
          {confirming === 'load' && toLoad && (
            <p className="flex items-start gap-1 text-sm text-amber-500">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              {t('dwarfSchedule.confirmLoad', { name, day: toLoad.startTime ? fmtDay(toLoad.startTime) : '' })}
            </p>
          )}
          {loadMut.isError && (
            <p role="alert" className="flex items-start gap-1 text-sm text-red-500"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{errorText(loadMut.error)}</p>
          )}
          {deleteMut.isError && (
            <p role="alert" className="flex items-start gap-1 text-sm text-red-500"><XCircle className="mt-0.5 h-4 w-4 shrink-0" />{errorText(deleteMut.error)}</p>
          )}
          {deleted && (
            <p role="status" className="flex items-start gap-1 text-sm text-emerald-500">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>
                {t('dwarfSchedule.deleted', { count: deleted.count, name })}
                {deleted.blocks > 0 && <> {t('dwarfSchedule.blocksRemoved', { count: deleted.blocks })}</>}
              </span>
            </p>
          )}

          {schedules.length > 0 && (
            <div className="flex flex-wrap items-center justify-end gap-2">
              {confirming && (
                <button type="button" onClick={() => setConfirming(null)} disabled={busy} className={buttonClasses(isDark, 'neutral')}>
                  {t('planRun.cancel')}
                </button>
              )}
              <button
                type="button"
                disabled={!toLoad || busy}
                onClick={onLoad}
                title={ticked.length > 1 ? t('dwarfSchedule.loadOne') : t('dwarfSchedule.loadTitle')}
                className={buttonClasses(isDark, 'accent')}
              >
                {loadMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Download className="h-4 w-4" aria-hidden="true" />}
                {confirming === 'load' ? t('dwarfSchedule.loadConfirm') : t('dwarfSchedule.load')}
              </button>
              <button
                type="button"
                disabled={selected.length === 0 || busy}
                onClick={onDelete}
                className={buttonClasses(isDark, 'danger')}
              >
                {deleteMut.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
                {confirming === 'delete' ? t('dwarfSchedule.deleteConfirm') : t('dwarfSchedule.delete')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  );
}
