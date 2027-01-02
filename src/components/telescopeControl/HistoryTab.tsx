/**
 * The control page's History tab: every finished session the telescope has logged, one list of nights. A night is a header that says what
 * it held and folds; its sessions read down in time order, with their figures in columns. A session opens its details, which hold its
 * readings (chart, CSV) and, for the object it is about, the standard sync into the library. A recording switched on by hand is in the
 * night it began, and the control to start or stop one is in the page header.
 */
import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ChevronRight, Circle, History } from 'lucide-react';
import { SessionPanel } from '../ui/Panel';
import { Tip } from '../ui/Tip';
import { buttonClasses } from './styles';
import { SessionDetailModal, SessionRow } from './SessionHistoryParts';
import { SESSION_GRID, SESSION_GRID_NARROW } from './ops/helpers';
import { useImportStatus } from './useImportStatus';
import { getScopeLog, setScopeRecording, syncScopeLogSession, type ScopeLogSession } from '../../lib/api/seestarScope';
import { useAuth } from '../../contexts/AuthContext';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { isUntargeted, mergeRuns, nightGroups, nightSummary, wantsSubFrames, type MosaicRun } from '../../lib/sessionHistory';

const POLL_MS = 30_000;

/** How many nights are listed before "Show earlier nights". A year of nights would be a very long page. */
const NIGHTS_SHOWN = 14;

type Shown = ScopeLogSession & { parts?: ScopeLogSession[]; mosaic?: MosaicRun | null; label?: string | null };

/** A start that stacked nothing: the telescope said how many frames it kept, and it was none. A planet or Moon view reports no count and stays. */
const isEmptyAttempt = (session: Pick<ScopeLogSession, 'framesStacked'>): boolean => session.framesStacked === 0;

interface Props {
  isDark: boolean;
  id: string;
  /** A narrow pane beside another telescope: one column of sessions whatever the window width. */
  compact?: boolean;
}

export function HistoryTab({ isDark, id, compact = false }: Props) {
  const { t } = useTranslation('settings');
  const h = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.history.${key}`, options);
  const l = (key: string) => t(`telescopeControl.ops.log.${key}`);
  const queryClient = useQueryClient();
  const logKey = ['seestar-log', id] as const;
  const log = useQuery({ queryKey: logKey, queryFn: () => getScopeLog(id), refetchInterval: POLL_MS, retry: false });
  const { isAdmin } = useAuth();
  const [rowSyncAsked, setRowSyncAsked] = useState(false);
  const status = useImportStatus(rowSyncAsked);
  const [openId, setOpenId] = useState<string | null>(null);
  // Nights the person opened or folded. A night not in here is open when it is the newest and folded when it is not, so a refetch never
  // changes what is showing.
  const [toggled, setToggled] = useState<Readonly<Record<string, boolean>>>({});
  const [nightLimit, setNightLimit] = useState(NIGHTS_SHOWN);
  // Nights whose empty attempts (nothing stacked) the person asked to see. They are hidden by default so a two-minute false start does not
  // sit at the same weight as a night's real run.
  const [showEmpty, setShowEmpty] = useState<ReadonlySet<string>>(new Set());
  // Sync from the row: the same standard sync the details window runs, with the profile's own sub-frame choice.
  const rowSync = useMutation({
    mutationFn: (session: ScopeLogSession) => syncScopeLogSession(id, session.id, wantsSubFrames(session, log.data?.syncsSubFrames ?? false)),
    onSuccess: () => setRowSyncAsked(true),
  });
  const toggle = useMutation({ mutationFn: (on: boolean) => setScopeRecording(id, on), onSuccess: next => queryClient.setQueryData(logKey, next) });
  const sessions = log.data?.sessions ?? [];
  // A refocus stops the work and starts it again: the sessions that makes are one run in the list.
  const listed: Shown[] = [...mergeRuns(sessions), ...sessions.filter(isUntargeted)];
  const groups = nightGroups(listed, { includeRecordings: true, earliestFirst: true });
  const open = listed.find(s => s.id === openId) ?? null;
  const recording = log.data?.recording;
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const syncingObject = status.data?.running ? status.data.currentObject : null;

  const recordingControl = (
    <div className="flex items-center gap-3">
      {recording?.recording && (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-500" role="status">
          <Circle className="h-2.5 w-2.5 animate-pulse fill-current" aria-hidden="true" />
          {l('recording')}
        </span>
      )}
      <Tip text={l('explain')} describe={false}>
        <button
          type="button"
          className={`${buttonClasses(isDark, recording?.manual ? 'danger' : 'neutral')} !px-2.5 !py-1 !text-xs`}
          disabled={toggle.isPending || !log.data}
          onClick={() => toggle.mutate(!recording?.manual)}
        >
          {recording?.manual ? l('stopRecording') : l('recordNow')}
        </button>
      </Tip>
    </div>
  );

  return (
    <div className="space-y-4">
      <SessionPanel title={h('page.title')} icon={History} hideHeader>
        <div className="mb-3 flex justify-end">{recordingControl}</div>
        {(log.isError || toggle.error) && <p role="alert" className="text-sm text-red-500">{(log.error ?? toggle.error)?.message}</p>}
        {rowSync.error instanceof Error && <p role="alert" className="text-sm text-red-500">{h('syncFailed', { message: rowSync.error.message })}</p>}
        {log.data && groups.length === 0 && <p className={`text-sm ${muted}`}>{h('page.empty')}</p>}
        <div className="space-y-3">
          {groups.slice(0, nightLimit).map((group, index) => {
            const isOpen = toggled[group.night] ?? index === 0;
            const empty = group.sessions.filter(isEmptyAttempt);
            const shown = showEmpty.has(group.night) ? group.sessions : group.sessions.filter(s => !isEmptyAttempt(s));
            const summary = nightSummary(group.sessions);
            const nightLabel = h('page.nightOf', { date: formatDate(dateFromKey(group.night), { weekday: 'long', month: 'long', day: 'numeric' }) });
            const total = `text-right text-sm tabular-nums font-normal ${muted}`;
            const sm = compact ? '' : 'sm:block';
            const xl = compact ? '' : 'xl:block';
            return (
              <section key={group.night} aria-label={nightLabel} className={`overflow-hidden rounded-xl border ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}>
                {/* The night's header is the fold button. Its totals sit in the same columns as the figures they add up. */}
                <h3 className="font-display text-sm font-semibold">
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setToggled(previous => ({ ...previous, [group.night]: !isOpen }))}
                    className={`${compact ? SESSION_GRID_NARROW : SESSION_GRID} w-full px-3 py-2.5 text-left transition ${isOpen ? (isDark ? 'bg-slate-800/50' : 'bg-slate-100') : ''} ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-100'}`}
                  >
                    <span className={`flex min-w-0 flex-wrap items-center gap-x-3 gap-y-0.5 ${compact ? 'col-span-3' : 'col-span-3 sm:col-span-2 xl:col-span-3'}`}>
                      <ChevronRight className={`h-4 w-4 shrink-0 transition-transform ${isOpen ? 'rotate-90' : ''} ${muted}`} aria-hidden="true" />
                      <span>{nightLabel}</span>
                      <span className={`flex flex-wrap items-center gap-x-2 text-xs font-normal ${muted}`}>
                        {summary.targets > 0 && <span>{h('page.targets', { count: summary.targets })}</span>}
                        {summary.storageFull > 0 && <span className="font-medium text-red-500">{h('page.storageFull', { count: summary.storageFull })}</span>}
                      </span>
                    </span>
                    <span className={`hidden ${total} ${sm}`}>{summary.imagingS > 0 ? formatDuration(summary.imagingS) : ''}</span>
                    <span className={`hidden ${xl}`} />
                    <span className={`hidden ${total} ${sm}`}>{summary.integratedS !== null && summary.integratedS > 0 ? formatDuration(summary.integratedS) : ''}</span>
                    <span className={`hidden ${total} ${sm}`}>{summary.framesStacked !== null ? (summary.framesDropped !== null ? `${formatNumber(summary.framesStacked)}/${formatNumber(summary.framesDropped)}` : formatNumber(summary.framesStacked)) : ''}</span>
                    <span className={`hidden ${xl}`} />
                    <span className={`hidden ${sm}`} />
                  </button>
                </h3>
                {isOpen && (
                  <div className={`border-t ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
                    {/* The columns are named once, over the rows; the rows themselves carry no labels, so they stay short. */}
                    {!compact && (
                      <div aria-hidden="true" className={`hidden px-3 py-1.5 text-[0.6875rem] font-medium uppercase tracking-[0.1em] sm:grid ${SESSION_GRID} ${muted}`}>
                        <span /><span />
                        <span className="hidden whitespace-nowrap text-right xl:block">{h('page.whenCol')}</span>
                        <span className="whitespace-nowrap text-right">{h('figures.duration')}</span>
                        <span className="hidden whitespace-nowrap text-right xl:block">{h('figures.exposure')}</span>
                        <span className="whitespace-nowrap text-right">{h('page.integrated')}</span>
                        <span className="whitespace-nowrap text-right">{h('page.framesCol')}</span>
                        <span className="hidden whitespace-nowrap text-right xl:block">{h('figures.verdict')}</span>
                        <span />
                      </div>
                    )}
                    <ul aria-label={h('listLabel')} className={`divide-y ${isDark ? 'divide-slate-800' : 'divide-slate-200'}`}>
                      {shown.map(session => (
                        <li key={session.id} className="min-w-0">
                          <SessionRow
                            isDark={isDark}
                            session={session}
                            compact={compact}
                            syncing={syncingObject !== null && session.objectId !== null && syncingObject === session.objectId}
                            onOpen={() => setOpenId(session.id)}
                            onSync={isAdmin && session.objectId !== null && !status.data?.running ? () => rowSync.mutate(session) : undefined}
                          />
                        </li>
                      ))}
                    </ul>
                    {empty.length > 0 && !showEmpty.has(group.night) && (
                      <button
                        type="button"
                        onClick={() => setShowEmpty(previous => new Set(previous).add(group.night))}
                        className={`m-2 text-xs underline-offset-2 hover:underline ${muted}`}
                      >
                        {h('page.emptyHidden', { count: empty.length })}
                      </button>
                    )}
                  </div>
                )}
              </section>
            );
          })}
        </div>
        {groups.length > nightLimit && (
          <button type="button" className={`${buttonClasses(isDark)} mt-3`} onClick={() => setNightLimit(limit => limit + NIGHTS_SHOWN)}>
            {h('page.showEarlier', { count: groups.length - nightLimit })}
          </button>
        )}
      </SessionPanel>

      {open && (
        <SessionDetailModal
          isDark={isDark}
          id={id}
          session={open}
          syncsSubFrames={log.data?.syncsSubFrames ?? false}
          onClose={() => setOpenId(null)}
        />
      )}
    </div>
  );
}
