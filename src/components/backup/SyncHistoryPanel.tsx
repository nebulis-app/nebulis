/**
 * The record of past syncs, grouped by day.
 *
 * The scheduler checks every few minutes and writes a row each time, so a flat list was mostly
 * "0 new files". Here each day is a heading with what it brought in, the runs that copied files or
 * failed get a row of their own, and a stretch of runs that found nothing folds into one line
 * ("6 checks, nothing new") that opens on click. A failed row is the only one with an icon, so it
 * is the one the eye stops on. A row that has detail opens the detail modal.
 */
import { useState } from 'react';
import { Tip } from '../ui/Tip';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  AlertTriangle, Ban, CalendarDays, CalendarPlus, ChevronDown, ChevronRight as Chevron,
  History, X,
} from 'lucide-react';
import { useInfiniteQuery } from '@tanstack/react-query';
import {
  getImportHistory, formatTransport,
  type ImportHistoryEntry, type ImportSkip, type TouchedSession,
} from '../../lib/api/library';
import { SkippedNotice } from '../SkippedNotice';
import { FailedFilesList } from '../FailedFilesList';
import { SkippedFilesModal } from './SkippedFilesModal';
import { DeletedSessionsModal } from './DeletedSessionsModal';
import { Modal } from '../ui/Modal';
import { Button } from '../ui/Button';
import { formatBytes } from '../../lib/utils';
import { formatDate, formatTimeAuto, formatNumber } from '../../lib/formatLocale';
import { groupHistoryByDay, type HistoryDay } from '../../lib/backupRun';
import { dateFromKey, localDateKey } from '../../lib/nightWindow';
import { useLocalToday } from '../../hooks/useLocalToday';

/** The server's cap on one history page. */
const PAGE_SIZE = 50;

export function SyncHistoryPanel({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('library');
  const [detail, setDetail] = useState<ImportHistoryEntry | null>(null);
  const today = useLocalToday();

  const { data, isLoading, isError, hasNextPage, fetchNextPage, isFetchingNextPage } = useInfiniteQuery({
    queryKey: ['import-history', 'list'],
    queryFn: ({ pageParam }) => getImportHistory(PAGE_SIZE, pageParam),
    initialPageParam: 0,
    getNextPageParam: (last, pages) => {
      const loaded = pages.reduce((n, p) => n + p.entries.length, 0);
      return loaded < last.total && last.entries.length > 0 ? loaded : undefined;
    },
    staleTime: 30_000,
  });

  const total = data?.pages[0]?.total ?? 0;
  const entries = data?.pages.flatMap(p => p.entries) ?? [];
  const days = groupHistoryByDay(entries);

  return (
    <>
      <section className={`rounded-2xl border ${
        isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
      }`}>
        <header className={`flex items-center gap-3 border-b px-5 py-3.5 ${
          isDark ? 'border-slate-800' : 'border-slate-100'
        }`}>
          <h2 className={`font-display flex items-center gap-2 font-semibold ${
            isDark ? 'text-white' : 'text-slate-900'
          }`}>
            <History className="h-4 w-4 text-accent-500" aria-hidden="true" />
            {t('syncHistoryPanel.title')}
            {total > 0 && (
              <span className={`text-xs font-normal tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                {t('syncHistoryPanel.runCount', { count: total, formatted: formatNumber(total) })}
              </span>
            )}
          </h2>
        </header>

        {isLoading ? (
          <p className={`px-5 py-6 text-sm ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('syncHistoryPanel.loading')}
          </p>
        ) : isError || !data ? (
          <p role="alert" className="flex items-center gap-2 px-5 py-6 text-sm text-red-500">
            <AlertTriangle className="h-4 w-4" aria-hidden="true" />
            {t('syncHistoryPanel.loadFailed')}
          </p>
        ) : total === 0 ? (
          <p className={`px-5 py-6 text-sm ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
            {t('syncHistoryPanel.empty')}
          </p>
        ) : (
          <>
            {days.map((day, i) => (
              <DaySection
                key={day.key}
                day={day}
                today={today}
                // The oldest day loaded may continue on the next page, so its totals would undercount.
                partial={i === days.length - 1 && !!hasNextPage}
                isDark={isDark}
                onOpen={setDetail}
              />
            ))}
            {hasNextPage && (
              <div className={`border-t px-5 py-3 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
                <Button variant="ghost" size="sm" onClick={() => fetchNextPage()} disabled={isFetchingNextPage}>
                  <ChevronDown className="h-4 w-4" aria-hidden="true" />
                  {isFetchingNextPage ? t('syncHistoryPanel.loadingOlder') : t('syncHistoryPanel.showOlder')}
                </Button>
              </div>
            )}
          </>
        )}
      </section>

      <SyncDetailModal entry={detail} isDark={isDark} onClose={() => setDetail(null)} />
    </>
  );
}

function dayLabel(key: string, today: string, t: (k: string) => string): string {
  if (key === today) return t('syncHistoryPanel.today');
  const yesterday = dateFromKey(today);
  yesterday.setDate(yesterday.getDate() - 1);
  if (key === localDateKey(yesterday)) return t('syncHistoryPanel.yesterday');
  return formatDate(dateFromKey(key), { weekday: 'short', month: 'short', day: 'numeric' });
}

function DaySection({
  day, today, partial, isDark, onOpen,
}: {
  day: HistoryDay;
  today: string;
  partial: boolean;
  isDark: boolean;
  onOpen: (entry: ImportHistoryEntry) => void;
}) {
  const { t } = useTranslation('library');
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';

  return (
    <div className={`border-t first:border-t-0 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
      <h3 className={`flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 px-5 pb-1.5 pt-4 ${muted}`}>
        <span className={`font-display text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
          {dayLabel(day.key, today, t)}
        </span>
        {!partial && (
          <span className="text-xs tabular-nums">
            {day.newFiles > 0
              ? `${t('syncHistoryPanel.newFiles', { count: day.newFiles })} · ${formatBytes(day.bytesNew)}`
              : t('syncHistoryPanel.nothingNew')}
            {day.failures > 0 && (
              <span className={isDark ? 'text-red-400' : 'text-red-700'}>
                {' · '}{t('syncHistoryPanel.failedCount', { count: day.failures })}
              </span>
            )}
          </span>
        )}
      </h3>
      <ul className="pb-2">
        {day.items.map(item => item.kind === 'run'
          ? <RunRow key={item.entry.id} entry={item.entry} isDark={isDark} onOpen={() => onOpen(item.entry)} />
          : <QuietRuns key={item.entries[0].id} entries={item.entries} isDark={isDark} onOpen={onOpen} />)}
      </ul>
    </div>
  );
}

const ROW = 'grid w-full grid-cols-[4.5rem_minmax(0,1fr)_auto] items-center gap-x-3 rounded-xl px-3 py-2 text-left text-sm';

function timeOf(iso: string): string {
  return formatTimeAuto(new Date(iso), { hour: 'numeric', minute: '2-digit' });
}

/**
 * Where a run's files came from. A sub-frame sync writes its telescope now, but older rows (and
 * folder imports) have none; the row's `source` tells those apart where it was recorded.
 */
function sourceName(entry: ImportHistoryEntry, t: (key: string) => string): string {
  if (entry.telescopeName) return entry.telescopeName;
  if (entry.source === 'subframe') return t('syncHistoryPanel.subFrameSync');
  if (entry.source === 'folder') return t('syncHistoryPanel.folderImport');
  return t('syncHistoryPanel.unknownSource');
}

function hasDetail(entry: ImportHistoryEntry): boolean {
  // A failed run carries no files and nothing skipped, so gating on content
  // alone used to hide details from exactly the rows worth inspecting.
  return !!entry.error || (entry.files?.length ?? 0) > 0 || (entry.skipped?.length ?? 0) > 0;
}

function RunRow({
  entry, isDark, onOpen, quiet = false,
}: {
  entry: ImportHistoryEntry;
  isDark: boolean;
  onOpen: () => void;
  /** A run inside an opened "nothing new" group: muted, so the group reads as one. */
  quiet?: boolean;
}) {
  const { t } = useTranslation('library');
  const skippedTotal = entry.skipped?.reduce((n, s) => n + s.count, 0) ?? 0;
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';
  const failTone = entry.canceled
    ? (isDark ? 'text-amber-400' : 'text-amber-700')
    : (isDark ? 'text-red-400' : 'text-red-700');

  const facts: string[] = [];
  if (entry.newFiles > 0) facts.push(t('syncHistoryPanel.newFiles', { count: entry.newFiles }));
  if (entry.bytesNew > 0) facts.push(formatBytes(entry.bytesNew));
  if (entry.filesErrored) facts.push(t('failedFiles.count', { count: entry.filesErrored }));
  if (skippedTotal > 0) facts.push(t('syncHistoryPanel.leftOut', { count: skippedTotal }));
  if (quiet && facts.length === 0 && !entry.error) facts.push(t('syncHistoryPanel.noNewFiles'));

  const body = (
    <>
      <span className={`tabular-nums ${quiet ? muted : isDark ? 'text-slate-300' : 'text-slate-600'}`}>
        {timeOf(entry.finishedAt)}
      </span>
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5">
        {entry.error && (
          <span className={`inline-flex shrink-0 items-center gap-1.5 font-medium ${failTone}`}>
            {entry.canceled
              ? <Ban className="h-3.5 w-3.5 self-center" aria-hidden="true" />
              : <AlertTriangle className="h-3.5 w-3.5 self-center" aria-hidden="true" />}
            {entry.canceled ? t('syncHistoryPanel.canceled') : t('syncHistoryPanel.failed')}
          </span>
        )}
        <span className={`shrink-0 ${quiet ? muted : isDark ? 'text-slate-200' : 'text-slate-800'} ${entry.newFiles > 0 ? 'font-medium' : ''}`}>
          {sourceName(entry, t)}
          {entry.transportKind && (
            <span className={`ml-1.5 text-xs font-normal ${muted}`}>{formatTransport(entry.transportKind)}</span>
          )}
          {entry.telescopeName && entry.source === 'subframe' && (
            <span className={`ml-1.5 text-xs font-normal ${muted}`}>· {t('syncHistoryPanel.subFrames')}</span>
          )}
        </span>
        {facts.length > 0 && (
          <span className={`text-xs tabular-nums ${muted}`}>{facts.join(' · ')}</span>
        )}
        {entry.error && (
          <span className={`min-w-0 max-w-full truncate text-xs ${failTone}`}>{entry.error}</span>
        )}
      </span>
      {hasDetail(entry)
        ? <Chevron className={`h-4 w-4 ${isDark ? 'text-slate-600' : 'text-slate-300'}`} aria-hidden="true" />
        : <span />}
    </>
  );

  if (!hasDetail(entry)) {
    return <li className="px-2"><div className={ROW}>{body}</div></li>;
  }

  return (
    <li className="px-2">
      <Tip
        text={entry.canceled ? t('syncHistoryPanel.viewCancellationDetails') : entry.error ? t('syncHistoryPanel.viewErrorDetails') : t('syncHistoryPanel.viewSyncDetails')}
        describe={false}
        className="block"
      >
      <button
        type="button"
        onClick={onOpen}
        className={`${ROW} transition-colors ${
          entry.error && !entry.canceled
            ? (isDark ? 'bg-red-500/5 hover:bg-red-500/10' : 'bg-red-50/60 hover:bg-red-50')
            : (isDark ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50')
        }`}
      >
        {body}
      </button>
      </Tip>
    </li>
  );
}

/** A stretch of runs that ended cleanly and found nothing, as one line that opens. */
function QuietRuns({
  entries, isDark, onOpen,
}: {
  entries: ImportHistoryEntry[];
  isDark: boolean;
  onOpen: (entry: ImportHistoryEntry) => void;
}) {
  const { t } = useTranslation('library');
  const [open, setOpen] = useState(false);
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';

  if (entries.length === 1) {
    return <RunRow entry={entries[0]} isDark={isDark} onOpen={() => onOpen(entries[0])} quiet />;
  }


  return (
    <li className="px-2">
      <button
        type="button"
        onClick={() => setOpen(v => !v)}
        aria-expanded={open}
        className={`${ROW} transition-colors ${muted} ${isDark ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50'}`}
      >
        <span className="tabular-nums">{timeOf(entries[0].finishedAt)}</span>
        <span className="min-w-0 truncate text-xs">
          {/* Newest first, so the last entry is where the stretch began. */}
          {t('syncHistoryPanel.quietChecks', { count: entries.length, time: timeOf(entries[entries.length - 1].finishedAt) })}
        </span>
        <ChevronDown className={`h-4 w-4 transition-transform ${open ? '' : '-rotate-90'} ${isDark ? 'text-slate-600' : 'text-slate-300'}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className={`ml-6 border-l sm:ml-[5.25rem] ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          {entries.map(entry => (
            <RunRow key={entry.id} entry={entry} isDark={isDark} onOpen={() => onOpen(entry)} quiet />
          ))}
        </ul>
      )}
    </li>
  );
}

function SyncDetailModal({
  entry, isDark, onClose,
}: {
  entry: ImportHistoryEntry | null;
  isDark: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('library');
  return (
    <Modal
      isOpen={!!entry}
      onClose={onClose}
      title={t('syncHistoryPanel.detailsTitle')}
      // Wide enough for the left-out table's reason, count, size and file-name columns.
      className={`flex max-h-[80vh] w-full max-w-2xl flex-col overflow-hidden rounded-2xl ${
        isDark ? 'bg-slate-900 border border-slate-800' : 'bg-white shadow-xl'
      }`}
    >
      {entry && (
        <>
          <div className={`flex items-center justify-between border-b px-5 py-4 ${
            isDark ? 'border-slate-800' : 'border-slate-200'
          }`}>
            <div>
              <h3 className={`font-display font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {t('syncHistoryPanel.detailsTitle')}
              </h3>
              <p className={`mt-0.5 text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
                {formatDate(new Date(entry.finishedAt), {
                  weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit',
                })}
                {' · '}{sourceName(entry, t)}
                {' · '}{t('syncHistoryPanel.newFiles', { count: entry.newFiles })}
                {entry.bytesNew > 0 && ` · ${formatBytes(entry.bytesNew)}`}
              </p>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label={t('syncHistoryPanel.close')}
              className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
                isDark ? 'hover:bg-slate-800 text-slate-400' : 'hover:bg-slate-100 text-slate-500'
              }`}
            >
              <X className="h-5 w-5" />
            </button>
          </div>

          {/* Keyed on entry.id: forces SyncDetailBody to remount (and its
              collapsed-file-list toggle to reset) when a different history
              row is opened, instead of carrying stale expand state over. */}
          <SyncDetailBody key={entry.id} entry={entry} isDark={isDark} onNavigate={onClose} />
        </>
      )}
    </Modal>
  );
}

function SyncDetailBody({
  entry, isDark, onNavigate,
}: {
  entry: ImportHistoryEntry;
  isDark: boolean;
  onNavigate: () => void;
}) {
  const { t } = useTranslation('library');
  const navigate = useNavigate();
  const [filesExpanded, setFilesExpanded] = useState(false);
  const [inspectSkip, setInspectSkip] = useState<ImportSkip | null>(null);
  const [showDeletedSessions, setShowDeletedSessions] = useState(false);
  const files = entry.files ?? [];
  // Newest night first, then by name: the night just imaged is the one people open this to find.
  // Split by whether the night is new, instead of a "New" pill on nearly every row.
  const nights = [...(entry.sessionsTouched ?? [])].sort((a, b) =>
    b.date.localeCompare(a.date) || a.objectName.localeCompare(b.objectName));
  const newNights = nights.filter(n => n.isNew);
  const addedNights = nights.filter(n => !n.isNew);

  const goTo = (path: string): void => {
    onNavigate();
    navigate(path);
  };

  return (
    <div className="flex-1 space-y-3 overflow-y-auto px-5 py-3">
      {/* First in the modal: on a failed run this is the whole story, and
          the row above truncates it. Wraps and stays selectable so the
          full host/share can be copied into a bug report. */}
      {entry.error && (
        <div className={`rounded-xl border p-3 ${
          entry.canceled
            ? (isDark ? 'bg-amber-500/10 border-amber-500/20' : 'bg-amber-50 border-amber-200')
            : (isDark ? 'bg-red-500/10 border-red-500/20' : 'bg-red-50 border-red-200')
        }`}>
          <div className="flex items-start gap-2">
            {entry.canceled
              ? <Ban className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
              : <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-red-500" />}
            <div className="min-w-0 space-y-1.5">
              <p className={`text-xs font-semibold ${
                entry.canceled
                  ? (isDark ? 'text-amber-300' : 'text-amber-700')
                  : (isDark ? 'text-red-300' : 'text-red-700')
              }`}>
                {entry.canceled ? t('syncHistoryPanel.wasCancelled') : t('syncHistoryPanel.wasFailed')}
              </p>
              <p className={`select-text break-words text-xs leading-relaxed ${
                entry.canceled
                  ? (isDark ? 'text-amber-200/90' : 'text-amber-800')
                  : (isDark ? 'text-red-200/90' : 'text-red-800')
              }`}>
                {entry.error}
              </p>
              {entry.telescopeName && (
                <p className={`text-[0.6875rem] ${
                  entry.canceled
                    ? (isDark ? 'text-amber-300/60' : 'text-amber-600/80')
                    : (isDark ? 'text-red-300/60' : 'text-red-600/80')
                }`}>
                  {entry.telescopeName}
                  {entry.transportKind && ` · ${formatTransport(entry.transportKind)}`}
                </p>
              )}
            </div>
          </div>
        </div>
      )}

      {entry.failedFiles && entry.failedFiles.length > 0 && (
        <div className="space-y-1.5">
          <p className={`text-xs font-semibold ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {t('failedFiles.count', { count: entry.filesErrored ?? entry.failedFiles.length })}
          </p>
          <FailedFilesList files={entry.failedFiles} total={entry.filesErrored ?? entry.failedFiles.length} isDark={isDark} />
        </div>
      )}

      {/* Above the file list on purpose: a user who opens this is usually
          looking for what is missing, not what arrived. */}
      <SkippedNotice
        skipped={entry.skipped}
        isDark={isDark}
        heading={total => t('syncHistoryPanel.leftOnTelescope', { count: total })}
        onInspect={setInspectSkip}
        onReviewDeletedSessions={() => setShowDeletedSessions(true)}
        layout="panel"
      />

      <SkippedFilesModal skip={inspectSkip} isDark={isDark} onClose={() => setInspectSkip(null)} />
      <DeletedSessionsModal
        isOpen={showDeletedSessions}
        isDark={isDark}
        onClose={() => setShowDeletedSessions(false)}
      />

      {newNights.length > 0 && (
        <TouchedSection
          label={t('syncHistoryPanel.newNights', { count: newNights.length })}
          icon={<CalendarDays className="h-3.5 w-3.5" aria-hidden="true" />}
          isDark={isDark}
        >
          {newNights.map(session => (
            <TouchedSessionRow key={`${session.objectId}|${session.date}`} session={session} isDark={isDark} onOpen={goTo} />
          ))}
        </TouchedSection>
      )}

      {addedNights.length > 0 && (
        <TouchedSection
          label={t('syncHistoryPanel.addedNights', { count: addedNights.length })}
          icon={<CalendarPlus className="h-3.5 w-3.5" aria-hidden="true" />}
          isDark={isDark}
        >
          {addedNights.map(session => (
            <TouchedSessionRow key={`${session.objectId}|${session.date}`} session={session} isDark={isDark} onOpen={goTo} />
          ))}
        </TouchedSection>
      )}

      {files.length > 0 && (
        <div>
          <button
            onClick={() => setFilesExpanded(v => !v)}
            className={`flex w-full items-center gap-1.5 rounded-lg px-1 py-1.5 text-xs font-semibold transition-colors ${
              isDark ? 'text-slate-500 hover:text-slate-300' : 'text-slate-400 hover:text-slate-600'
            }`}
            aria-expanded={filesExpanded}
          >
            <ChevronDown className={`h-3.5 w-3.5 shrink-0 transition-transform ${filesExpanded ? 'rotate-0' : '-rotate-90'}`} />
            {t('syncHistoryPanel.allFiles', { count: files.length })}
          </button>

          {filesExpanded && (
            <div className="mt-1 space-y-1">
              {files.map((file, i) => (
                <div
                  key={i}
                  className={`rounded-lg px-3 py-1.5 font-mono text-xs ${
                    isDark ? 'bg-slate-800/50 text-slate-400' : 'bg-slate-50 text-slate-500'
                  }`}
                >
                  {file}
                </div>
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function TouchedSection({
  label, icon, isDark, children,
}: {
  label: string;
  icon: React.ReactNode;
  isDark: boolean;
  children: React.ReactNode;
}) {
  return (
    <div>
      <h4 className={`flex items-center gap-1.5 px-2 text-[0.6875rem] font-semibold uppercase tracking-[0.12em] ${
        isDark ? 'text-slate-500' : 'text-slate-400'
      }`}>
        {icon}
        {label}
      </h4>
      <div className="mt-1 space-y-0.5">{children}</div>
    </div>
  );
}

function TouchedSessionRow({
  session, isDark, onOpen,
}: {
  session: TouchedSession;
  isDark: boolean;
  onOpen: (path: string) => void;
}) {
  const day = dateFromKey(session.date);
  // The year only when it is not this one.
  const dateLabel = formatDate(day, day.getFullYear() === new Date().getFullYear()
    ? { weekday: 'short', month: 'short', day: 'numeric' }
    : { month: 'short', day: 'numeric', year: 'numeric' });
  return (
    <button
      type="button"
      onClick={() => onOpen(`/observations/${encodeURIComponent(session.objectId)}/${session.date}`)}
      className={`flex w-full items-center gap-3 rounded-lg px-2 py-1.5 text-left text-sm transition-colors ${
        isDark ? 'hover:bg-slate-800/70' : 'hover:bg-slate-50'
      }`}
    >
      <span className={`min-w-0 flex-1 truncate ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{session.objectName}</span>
      {/* Its own column, so the nights line up down the list. */}
      <span className={`shrink-0 text-xs tabular-nums ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{dateLabel}</span>
      <Chevron className={`h-3.5 w-3.5 shrink-0 ${isDark ? 'text-slate-600' : 'text-slate-300'}`} />
    </button>
  );
}
