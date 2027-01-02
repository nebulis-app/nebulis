/**
 * The parts of the History tab that show one finished session: its row in the list, its picture and library state, and the details
 * window, where the object it is about can be synced into the library through the standard sync.
 */
import { useEffect, useState } from 'react';
import { Checkbox } from '../ui/Checkbox';
import { Link } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, ImageOff, Layers, Loader2, RefreshCw, Trash2, X } from 'lucide-react';
import { Modal } from '../ui/Modal';
import { buttonClasses } from './styles';
import { useImportStatus } from './useImportStatus';
import type { ImportStatus } from '../../lib/api/library';
import { Sparkline } from './ops/Sparkline';
import { SessionLogDetail } from './ops/SessionLogDetail';
import { deleteScopeLogSession, deleteScopeSubFolders, downloadScopeLogCsv, getScopeSubFolders, syncScopeLogSession, type ScopeLogSession } from '../../lib/api/seestarScope';
import { formatBytes } from '../../lib/utils';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { SESSION_GRID, SESSION_GRID_NARROW, formatTemp } from './ops/helpers';
import { useTempUnit } from '../../hooks/useTempUnit';
import { hasItsFrames, integrationSeconds, ranOutOfSpace, sessionVerdict, wantsSubFrames, type MosaicRun, type SessionVerdict } from '../../lib/sessionHistory';
import { useControlClock } from '../../hooks/useControlClock';

/** A session, or a run made of several (see `mergeRuns`), which is a mosaic when its parts were its panels. */
type ShownSession = ScopeLogSession & { parts?: ScopeLogSession[]; mosaic?: MosaicRun | null; label?: string | null };


/** The color of a measured frame quality, as the details window and the star-health charts use it. */
const QUALITY_TONE: Record<NonNullable<ScopeLogSession['health']>['status'], string> = {
  unknown: 'text-slate-400',
  good: 'text-emerald-500',
  watch: 'text-amber-500',
  poor: 'text-red-500',
};

/** What a session is called: its target, or for one with no target how it began. */
function sessionName(h: (key: string) => string, session: Pick<ShownSession, 'target' | 'reason' | 'label'>): string {
  return (session.target?.trim() ?? '') !== '' ? (session.label ?? session.target as string) : h(session.reason === 'manual' ? 'page.handRecording' : 'page.noTarget');
}

/** The verdict in a few words: how the stars looked, or what cost the session its frames. */
function verdictLabel(h: (key: string, options?: Record<string, unknown>) => string, verdict: SessionVerdict): string {
  if (verdict.cause === 'kept') return h('verdict.kept', { percent: formatNumber(verdict.percent ?? 0) });
  return verdict.cause === 'storage' ? h('verdict.storage') : h(`verdict.${verdict.status}`);
}

/** The dot beside a measured frame quality. */
const QUALITY_DOT: Record<NonNullable<ScopeLogSession['health']>['status'], string> = {
  unknown: 'bg-slate-400',
  good: 'bg-emerald-500',
  watch: 'bg-amber-500',
  poor: 'bg-red-500',
};

/**
 * One finished session in a night's table: its picture, what it was and how it began, and its figures in columns that line up from row to
 * row. The status is for what needs doing: Sync where the library lacks the object, a spinner while it copies. A session already in the
 * library is said so to a screen reader and not drawn, since nearly every row is. A recording switched on by hand has no target, so it is
 * named for what it is and has nothing to sync.
 */

export function SessionRow({ isDark, session, compact = false, syncing, onOpen, onSync }: { isDark: boolean; session: ShownSession; /** A narrow pane: figures under the name, not in columns, whatever the window width. */ compact?: boolean; syncing: boolean; onOpen: () => void; onSync?: () => void }) {
  const { clock } = useControlClock();
  const timeOf = (iso: string) => clock(new Date(iso));
  const { t } = useTranslation('settings');
  const h = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.history.${key}`, options);
  const integration = integrationSeconds(session);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const name = sessionName(h, session);
  const starSize = session.health?.medianFwhm != null ? `${formatNumber(session.health.medianFwhm, { maximumFractionDigits: 1 })} px` : null;
  const verdict = sessionVerdict(session);
  const parts = session.parts?.length ?? 0;
  const mosaic = session.mosaic ?? null;
  const range = `${timeOf(session.startedAt)}${session.endedAt ? `–${timeOf(session.endedAt)}` : ''}`;
  const filter = session.filterName ? h('page.filter', { name: session.filterName }) : null;
  // The telescope's own count has a dropped figure beside it. A count that comes from the library's files does not, and says where it came from.
  const libraryFrames = session.framesStacked === null ? session.libraryFrames ?? null : null;
  const frames = session.framesStacked !== null ? `${formatNumber(session.framesStacked)}/${formatNumber(session.framesDropped ?? 0)}` : libraryFrames !== null ? formatNumber(libraryFrames) : null;
  const framesTip = libraryFrames !== null ? h('page.libraryFrames', { count: libraryFrames }) : undefined;
  const exposure = session.exposureS ?? session.libraryExposureS ?? null;
  const gathered = session.framesStacked !== null
    ? h('page.frames', { stacked: formatNumber(session.framesStacked), dropped: formatNumber(session.framesDropped ?? 0) })
    : framesTip ?? null;
  const narrow = [formatDuration(session.durationS), integration !== null ? h('integration', { time: formatDuration(integration) }) : null, filter, gathered].filter(Boolean).join(' · ');
  // The columns a wide screen adds, or the small breakpoint adds: never in a narrow pane, whatever the window.
  const sm = compact ? '' : 'sm:block';
  const xl = compact ? '' : 'xl:block';
  const figure = `hidden text-right font-display text-sm tabular-nums ${muted}`;
  return (
    <div className={`relative ${compact ? SESSION_GRID_NARROW : SESSION_GRID} px-3 py-1.5 transition ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-100'}`}>
      <Thumb isDark={isDark} session={session} />
      <div className="min-w-0">
        {/* The name is the button, and its box is stretched over the whole row, so the row opens the details; the status sits above it. */}
        <span className="flex min-w-0 items-center gap-1.5">
          <button type="button" onClick={onOpen} className="block min-w-0 truncate text-left font-display font-medium after:absolute after:inset-0">{name}</button>
          {mosaic && (
            <span className={`pointer-events-none inline-flex shrink-0 items-center gap-1 rounded-full px-1.5 py-px text-[0.6875rem] font-medium ${isDark ? 'bg-accent-500/15 text-accent-400' : 'bg-accent-500/10 text-accent-600'}`}>
              <Layers className="h-3 w-3" aria-hidden="true" />
              {h('page.mosaic')}
            </span>
          )}
        </span>
        <span className={`block truncate text-xs ${muted}`}>
          <span className={compact ? '' : 'xl:hidden'}>{range} · </span>
          {h(`page.reason.${session.reason}`)}
          {filter && (
            <span className={`ml-1.5 inline-flex items-center rounded-full border px-1.5 py-px text-[0.6875rem] font-medium ${isDark ? 'border-slate-600 text-slate-300' : 'border-slate-300 text-slate-600'}`}>
              {filter}
            </span>
          )}
        </span>
        {(ranOutOfSpace(session) || parts > 1) && (
          <span className="flex flex-wrap items-center gap-x-3 text-xs">
            {ranOutOfSpace(session) && (
              <span className="flex items-center gap-1 truncate font-medium text-red-500">
                <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                {h('outOfSpaceShort')}
              </span>
            )}
            {mosaic ? (
              <span className={muted}>{h('page.mosaicPanels', { count: mosaic.panels })}</span>
            ) : parts > 1 ? (
              <span className={muted}>{h('page.parts', { count: parts })}</span>
            ) : null}
          </span>
        )}
        <span className={`block truncate text-xs ${compact ? '' : 'sm:hidden'} ${muted}`}>{narrow}</span>
      </div>
      <span className={`${figure} ${xl}`}>{range}</span>
      <span className={`${figure} ${sm}`}>{formatDuration(session.durationS)}</span>
      <span className={`${figure} ${xl}`}>{exposure !== null ? `${formatNumber(exposure)} s` : ''}</span>
      <span className={`hidden text-right text-sm tabular-nums ${sm}`}>{integration !== null ? formatDuration(integration) : ''}</span>
      <span className={`${figure} ${sm}`} title={framesTip}>{frames ?? ''}</span>
      <span className={`hidden items-center justify-end gap-1.5 text-xs ${compact ? '' : 'xl:flex'}`}>
        {verdict && (
          <>
            <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${QUALITY_DOT[verdict.status]}`} aria-hidden="true" />
            {starSize !== null && <span className={`tabular-nums ${muted}`}>{starSize}</span>}
            <span className={`truncate font-medium ${QUALITY_TONE[verdict.status]}`}>{verdictLabel(h, verdict)}</span>
          </>
        )}
      </span>
      <div className="relative z-10 flex justify-end">
        {syncing ? (
          <span className="inline-flex shrink-0 items-center gap-1 text-xs text-sky-500"><Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />{h('syncing')}</span>
        ) : hasItsFrames(session) ? (
          <span className="sr-only">{h('inLibrary')}</span>
        ) : onSync ? (
          <button
            type="button"
            onClick={onSync}
            aria-label={h('sync', { name: session.label ?? session.target })}
            className={`${buttonClasses(isDark)} shrink-0 !gap-1 !px-2.5 !py-1 !text-xs`}
          >
            <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
            {h('syncShort')}
          </button>
        ) : null}
      </div>
    </div>
  );
}

function Thumb({ isDark, session, large = false }: { isDark: boolean; session: ScopeLogSession; large?: boolean }) {
  const { t } = useTranslation('settings');
  const label = (key: string) => t(`telescopeControl.history.${key}`);
  const size = large ? 'h-56 w-32' : 'h-10 w-[2.25rem]';
  if (session.pictureUrl) {
    return <img src={session.pictureUrl} alt={large ? t('telescopeControl.history.pictureAlt', { name: sessionName(label, session) }) : ''} className={`${size} shrink-0 rounded-lg object-cover`} loading="lazy" />;
  }
  return (
    <span className={`${size} flex shrink-0 items-center justify-center rounded-lg ${isDark ? 'bg-slate-800 text-slate-500' : 'bg-slate-100 text-slate-400'}`} aria-hidden={!large}>
      <ImageOff className={large ? 'h-8 w-8' : 'h-3.5 w-3.5'} aria-hidden="true" />
    </span>
  );
}

function Figure({ label, value }: { label: string; value: string }) {
  return (
    <div className="min-w-0">
      <dt className="text-xs opacity-70">{label}</dt>
      <dd className="font-display tabular-nums text-sm">{value}</dd>
    </div>
  );
}

/** A target's name and its sub-frame folder's name ("NGC 925" and "NGC 925_sub") compared the way the telescope spells them. */
const folderKey = (name: string): string => name.toLowerCase().replace(/[^a-z0-9]/g, '').replace(/sub$/, '');

/**
 * After a session is in the library: what is left of that target's sub-frames on the telescope, with a way to free it. It uses the same
 * fenced delete as Free up space (only a folder listed on the share right now, admin only, refused while the scope images or a sync runs),
 * and asks a second time with the exact size. Files without a copy in the library are said so, because deleting them loses them.
 */
function FreeSubFrames({ isDark, id, target }: { isDark: boolean; id: string; target: string | null }) {
  const { t } = useTranslation('settings');
  const h = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.history.freeSubs.${key}`, options);
  const queryClient = useQueryClient();
  const [confirming, setConfirming] = useState(false);
  const [freed, setFreed] = useState<number | null>(null);
  const subs = useQuery({ queryKey: ['seestar-subs', id], queryFn: () => getScopeSubFolders(id), retry: false, staleTime: 30_000 });
  // An answer that is not a list (an older server, a proxy's error page read as JSON) is no answer: nothing is offered.
  const folders = subs.data?.folders;
  const folder = target === null || !Array.isArray(folders) ? undefined : folders.find(f => !f.hasFolders && f.files > 0 && folderKey(f.name) === folderKey(target));
  const free = useMutation({
    mutationFn: () => deleteScopeSubFolders(id, [folder?.name ?? '']),
    onSuccess: result => {
      setConfirming(false);
      setFreed(result.bytesFreed);
      void queryClient.invalidateQueries({ queryKey: ['seestar-subs', id] });
      void queryClient.invalidateQueries({ queryKey: ['seestar-storage-forecast', id] });
      void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry', id] });
    },
  });
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  if (freed !== null) return <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-500"><CheckCircle2 className="h-4 w-4" aria-hidden="true" />{h('done', { size: formatBytes(freed) })}</p>;
  if (!folder) return null;
  const size = formatBytes(folder.bytes);
  return (
    <div className={`space-y-1.5 rounded-xl border px-3 py-2 text-sm ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
      <p>{h('present', { size, count: folder.frames })}</p>
      {folder.notCopied > 0 && <p className="text-amber-500">{folder.framesNotCopied > 0 ? h('notCopied', { count: folder.framesNotCopied }) : t('telescopeControl.ops.cleanup.otherNotCopied', { count: folder.notCopied })}</p>}
      {confirming ? (
        <div className="flex flex-wrap items-center gap-2">
          <span className={`text-xs ${muted}`}>{h('confirm')}</span>
          <button type="button" className={buttonClasses(isDark, 'dangerOutline')} disabled={free.isPending} onClick={() => free.mutate()}>
            {free.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Trash2 className="h-4 w-4" aria-hidden="true" />}
            {h('delete', { size })}
          </button>
          <button type="button" className={buttonClasses(isDark)} disabled={free.isPending} onClick={() => setConfirming(false)}>{h('keep')}</button>
        </div>
      ) : (
        <button type="button" className={buttonClasses(isDark)} onClick={() => setConfirming(true)}>
          <Trash2 className="h-4 w-4" aria-hidden="true" />{h('button', { size })}
        </button>
      )}
      {free.error instanceof Error && <p role="alert" className="text-xs text-red-500">{free.error.message}</p>}
    </div>
  );
}

export function SessionDetailModal({ isDark, id, session, syncsSubFrames, onClose }: { isDark: boolean; id: string; session: ShownSession; syncsSubFrames: boolean; onClose: () => void }) {
  const { clock } = useControlClock();
  const timeOf = (iso: string) => clock(new Date(iso));
  const { t } = useTranslation('settings');
  const h = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.history.${key}`, options);
  const queryClient = useQueryClient();
  const [includeSubFrames, setIncludeSubFrames] = useState(wantsSubFrames(session, syncsSubFrames));
  const [asked, setAsked] = useState(false);
  const [wasRunning, setWasRunning] = useState(false);
  // What the sync this window started ended as. It shows at once and survives the session list being fetched again.
  const [outcome, setOutcome] = useState<{ ok: true } | { ok: false; message: string } | null>(null);
  const status = useImportStatus(asked);
  const running = status.data?.running === true;
  const finish = (ended: ImportStatus | undefined) => {
    setAsked(false);
    const failed = ended?.error && !ended.canceled ? ended.error : null;
    if (failed) setOutcome({ ok: false, message: failed });
    else if (!ended?.canceled) setOutcome({ ok: true });
  };
  const sync = useMutation({
    mutationFn: () => syncScopeLogSession(id, session.id, includeSubFrames),
    onSuccess: async () => {
      setOutcome(null);
      // A small sync can be over before the next look at the status, so look now: the server marked it running before it answered.
      const now = await status.refetch();
      if (now.isSuccess && !now.data.running) finish(now.data);
      else setAsked(true);
    },
  });
  const csv = useMutation({ mutationFn: () => downloadScopeLogCsv(id, session) });
  // Deleting a run deletes every logged session it is made of. The pictures in the library are not touched, only the History entry and its readings.
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const remove = useMutation({
    mutationFn: async () => { for (const part of session.parts ?? [session]) await deleteScopeLogSession(id, part.id); },
    // Refreshed whether or not every part went: a part that was deleted before another failed must not still be listed.
    onSettled: () => { void queryClient.invalidateQueries({ queryKey: ['seestar-log', id] }); },
    onSuccess: onClose,
  });

  // The sync this window started has run and stopped: say how it ended. Set while rendering, the way React asks for state that follows
  // from other state, and not in an effect.
  if (asked && running !== wasRunning) {
    setWasRunning(running);
    if (wasRunning && !running) finish(status.data);
  }
  // Once it has ended, the session list is asked again so "In library" shows there too.
  useEffect(() => {
    if (outcome) void queryClient.invalidateQueries({ queryKey: ['seestar-log', id] });
  }, [outcome, id, queryClient]);

  const integration = integrationSeconds(session);
  const health = session.health;
  const dash = '-';
  const number = (v: number | null, digits = 0) => (v === null ? dash : formatNumber(v, { maximumFractionDigits: digits, minimumFractionDigits: digits }));
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const tempUnit = useTempUnit();
  // Only what is known: a planet or Moon session has no stack figures, and a row of dashes says nothing.
  const figures: Array<{ label: string; value: string }> = [];
  const add = (label: string, value: string | null) => { if (value !== null) figures.push({ label, value }); };
  add(h('figures.integration'), integration !== null ? formatDuration(integration) : null);
  add(h('figures.frames'), session.framesStacked !== null ? `${number(session.framesStacked)} / ${number(session.framesDropped)}` : null);
  add(h('figures.libraryFrames'), session.framesStacked === null && (session.libraryFrames ?? null) !== null ? number(session.libraryFrames ?? null) : null);
  const exposureShown = session.exposureS ?? session.libraryExposureS ?? null;
  add(h('figures.exposure'), exposureShown !== null ? `${number(exposureShown)} s` : null);
  add(h('figures.filter'), session.filterName ?? null);
  add(h('figures.duration'), formatDuration(session.durationS));
  if (health) {
    add(h('figures.starSize'), health.medianFwhm !== null ? `${number(health.medianFwhm, 1)} px` : null);
    add(h('figures.stars'), number(health.medianStars));
    add(h('figures.roundness'), health.medianElongation !== null ? number(health.medianElongation, 2) : null);
  }
  const verdict = sessionVerdict(session);
  add(h('figures.verdict'), verdict && verdictLabel(h, verdict));
  add(h('figures.battery'), session.startBattery === null || session.endBattery === null ? null
    : session.pluggedIn ? h('pluggedIn', { percent: number(session.endBattery) })
    : `${number(session.startBattery)}% → ${number(session.endBattery)}%`);
  add(h('figures.temperature'), session.maxCpuTempC !== null ? formatTemp(session.maxCpuTempC, tempUnit) : null);
  add(h('figures.wifi'), session.minSignalDbm !== null ? `${number(session.minSignalDbm)} dBm` : null);
  const synced = !running && outcome?.ok !== false && (outcome?.ok === true || hasItsFrames(session));
  const progress = running && status.data && status.data.filesTotal > 0 ? h('progress', { done: status.data.filesDone, total: status.data.filesTotal }) : null;

  return (
    <Modal isOpen onClose={onClose} title={sessionName(h, session)}>
      <div className={`mx-4 flex max-h-[88vh] w-full max-w-2xl flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900 text-slate-100' : 'border-slate-200 bg-white text-slate-900'}`}>
        <div className={`flex items-start justify-between gap-3 border-b px-5 py-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className="min-w-0">
            <h3 className="font-display text-lg font-semibold">{sessionName(h, session)}</h3>
            <p className={`mt-0.5 text-sm ${muted}`}>
              {h('when', { night: formatDate(dateFromKey(session.night), { weekday: 'short', month: 'short', day: 'numeric' }), start: timeOf(session.startedAt), end: session.endedAt ? timeOf(session.endedAt) : dash })}
              {session.siteName ? ` · ${session.siteName}` : ''}
            </p>
          </div>
          <button type="button" onClick={onClose} aria-label={h('close')} className={`-mr-1 shrink-0 rounded-lg p-1.5 ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}>
            <X className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto px-5 py-4">
          {ranOutOfSpace(session) && (
            <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-500/40 bg-red-500/10 px-3 py-2 text-sm text-red-500">
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {h('outOfSpace', { free: number(session.minFreeMb), time: timeOf(session.endedAt ?? session.startedAt) })}
            </p>
          )}
          <div className="flex gap-4">
            {session.pictureUrl && (
              <div className="shrink-0">
                <Thumb isDark={isDark} session={session} large />
              </div>
            )}
            <div className="min-w-0 flex-1 space-y-3">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-3 sm:grid-cols-3">
                {figures.map(f => <Figure key={f.label} label={f.label} value={f.value} />)}
              </dl>
              {health && session.healthFrames.length > 1 && (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <p className={`mb-1 text-xs ${muted}`}>{h('figures.starSize')}</p>
                    <Sparkline values={session.healthFrames.map(f => f.fwhm)} label={h('figures.starSize')} />
                  </div>
                  <div>
                    <p className={`mb-1 text-xs ${muted}`}>{h('figures.stars')}</p>
                    <Sparkline values={session.healthFrames.map(f => f.starCount)} label={h('figures.stars')} />
                  </div>
                </div>
              )}
              {!health && <p className={`text-xs ${muted}`}>{h('notMeasured')}</p>}
            </div>
          </div>

          {(session.parts?.length ?? 0) > 1 && (
            <section aria-label={session.mosaic ? h('panelsTitle') : h('partsTitle')}>
              <h3 className="mb-1 text-xs font-semibold opacity-70">{session.mosaic ? h('panelsTitle') : h('partsTitle')}</h3>
              <ol className="space-y-0.5 text-sm">
                {session.parts?.map(part => (
                  <li key={part.id} className="flex flex-wrap items-baseline justify-between gap-x-3">
                    <span className="flex min-w-0 items-baseline gap-2">
                      <span className="shrink-0 font-display tabular-nums text-xs">{timeOf(part.startedAt)}{part.endedAt ? `–${timeOf(part.endedAt)}` : ''}</span>
                      {session.mosaic && part.target && <span className="truncate text-xs opacity-70">{part.target}</span>}
                    </span>
                    <span className="text-xs opacity-70">
                      {part.framesStacked !== null ? h('page.frames', { stacked: formatNumber(part.framesStacked), dropped: formatNumber(part.framesDropped ?? 0) }) : formatDuration(part.durationS)}
                    </span>
                  </li>
                ))}
              </ol>
            </section>
          )}

          {/* The chart and events are for looking into a night; they stay folded so the summary and the sync stay in view. */}
          <details className={`rounded-xl border ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <summary className="cursor-pointer select-none px-3 py-2 text-sm font-medium">{h('readings')}</summary>
            <div className="space-y-3 px-3 pb-3 pt-1">
              <SessionLogDetail isDark={isDark} id={id} session={session} />
              <button type="button" className={buttonClasses(isDark)} disabled={csv.isPending} onClick={() => csv.mutate()}>
                <Download className="h-4 w-4" aria-hidden="true" />
                {h('csv')}
              </button>
            </div>
          </details>
        </div>

        <div className={`space-y-2 border-t px-5 py-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          <div className="flex flex-wrap items-center gap-2">
            {session.objectId && (
              <button type="button" className={buttonClasses(isDark, 'accent')} disabled={running || sync.isPending} onClick={() => sync.mutate()}>
                {running ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <RefreshCw className="h-4 w-4" aria-hidden="true" />}
                {running ? (progress ?? h('syncing')) : synced || hasItsFrames(session) ? h('syncAgain') : h('sync', { name: session.objectId })}
              </button>
            )}
            {session.objectId && (
              <Checkbox className="!min-h-0 !gap-2" checked={includeSubFrames} onChange={setIncludeSubFrames} disabled={running}>
                {h('includeSubFrames')}
              </Checkbox>
            )}
            {(session.inLibrary || outcome?.ok === true) && session.objectId && (
              <Link to={`/object/${encodeURIComponent(session.objectId)}`} className={`${buttonClasses(isDark)} ml-auto`}>
                <ExternalLink className="h-4 w-4" aria-hidden="true" />
                {h('openInLibrary')}
              </Link>
            )}
          </div>
          {synced && (
            <p role="status" className="inline-flex items-center gap-1.5 text-sm font-medium text-emerald-500">
              <CheckCircle2 className="h-4 w-4" aria-hidden="true" />
              {h('syncedToLibrary')}
            </p>
          )}
          {outcome?.ok === false && <p role="alert" className="text-sm text-red-500">{h('syncFailed', { message: outcome.message })}</p>}
          {(session.inLibrary || outcome?.ok === true) && !running
            && [...new Set((session.parts ?? [session]).map(part => part.target))].map(target => <FreeSubFrames key={target} isDark={isDark} id={id} target={target} />)}
          <p className={`text-xs ${muted}`}>{h('syncHelp')}</p>
          {/* Delete is rare and final, so it sits at the bottom with its note, not among the buttons people use. */}
          <div className={`flex items-center justify-between gap-3 border-t pt-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <p className={`text-xs ${muted}`}>{h('deleteNote')}</p>
            <button
              type="button"
              className={`${buttonClasses(isDark, confirmingDelete ? 'danger' : 'neutral')} shrink-0`}
              disabled={remove.isPending}
              onClick={() => (confirmingDelete ? remove.mutate() : setConfirmingDelete(true))}
              onBlur={() => setConfirmingDelete(false)}
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
              {confirmingDelete ? h('confirmDeleteSession') : h('deleteSession')}
            </button>
          </div>
          {(sync.error ?? csv.error ?? remove.error) && <p role="alert" className="text-sm text-red-500">{(sync.error ?? csv.error ?? remove.error)?.message}</p>}
        </div>
      </div>
    </Modal>
  );
}
