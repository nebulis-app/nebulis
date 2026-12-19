/**
 * The Subframes tab's front page: one row per night, and the review queue.
 *
 * This is the object-wide answer to "what still needs me". Each row says how many frames of that
 * night carry a finding with no decision yet, and the header adds them up, so opening one night is a
 * choice rather than a guess. A night's row is built from the same server report the review list reads,
 * cut down to each frame's path, grade and decision, and counted by the same `queueOf`, so the count
 * here and the queue there cannot disagree.
 *
 * Every night is asked for at once, on purpose, in one request. The header's total is the point of the
 * page, and a total that only arrives once every row has been scrolled past is worse than no total: it
 * says "checking" while looking finished. The server answers it from stored measurements and the library
 * index without touching the files, so it costs tens of milliseconds a night.
 */
import { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, ArrowUpDown, Ban, CheckCircle2, Loader2 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { queueOf } from '../../lib/frameReview/logic';
import { useFrameNights } from '../../lib/frameReview/useFrameNights';
import { useRejectBadFrames } from '../../lib/frameReview/useRejectBadFrames';
import { ConfirmModal } from '../ConfirmModal';
import { useSunWording } from './solarObjectContext';
import { NightQueueChip } from './NightQueueChip';
import { SubframeSets } from './SubframeSets';
import type { MediaGroup } from '../../lib/api/library';

export function SubframeNights({ objectId, objectName = '', nights, isAdmin, onOpen, oldestFirst, onOldestFirstChange, onFramesDeleted }: {
  objectId: string;
  /** For the review list a setting opens. */
  objectName?: string;
  onFramesDeleted?: () => void;
  nights: MediaGroup[];
  /** Deciding frames is for an administrator: the server refuses anyone else. */
  isAdmin: boolean;
  onOpen: (date: string) => void;
  /** The order the nights are listed in. */
  oldestFirst: boolean;
  onOldestFirstChange: (oldest: boolean) => void;
}) {
  const { t } = useTranslation('library');
  const { t: tFrames } = useTranslation('observations');
  const { isDark } = useTheme();
  
  // A night with no date has nothing to analyse ("no night" grouping), so only dated ones are asked.
  const dated = useMemo(() => nights.filter((n): n is MediaGroup & { date: string } => !!n.date), [nights]);

  const dates = useMemo(() => dated.map(n => n.date), [dated]);
  const nightsQuery = useFrameNights(objectId, dates);
  // The same frames cut by night (the default) or by setting over every night, as a stacking program groups them.
  const [cut, setCut] = useState<'night' | 'setting'>('night');

  const { queues, failedDates } = useMemo(() => {
    const byDate = new Map<string, ReturnType<typeof queueOf>>();
    const failing = new Set<string>();
    // The request as a whole failing leaves every night unanswered, which is settled too.
    if (nightsQuery.isError) for (const d of dates) failing.add(d);
    for (const night of nightsQuery.data?.nights ?? []) {
      if ('error' in night) failing.add(night.date);
      else byDate.set(night.date, queueOf(night));
    }
    return { queues: byDate, failedDates: failing };
  }, [dates, nightsQuery.data, nightsQuery.isError]);

  // A night that fails is settled too, or the header would say "checking" for the life of the page.
  const failed = failedDates.size;
  const loaded = queues.size;
  const settled = loaded + failed >= dated.length;
  const allLoaded = settled && failed === 0;
  const queueList = [...queues.values()];
  const toDecide = queueList.reduce((sum, q) => sum + q.toDecide, 0);
  const measured = queueList.reduce((sum, q) => sum + q.measured, 0);
  // Every frame read (or known unreadable) and every flag answered. An unmeasured night is never
  // "decided", which is the whole reason the queue exists.
  const allDone = allLoaded
    && toDecide === 0
    && queueList.every(q => q.complete && q.measured > 0);
  const ungraded = settled && failed === 0 && queueList.length > 0 && queueList.every(q => !q.graded);
  // Frames and nights come from the nights that can be opened, so the sentence and the rows agree.
  const frameCount = dated.reduce((sum, n) => sum + n.frames, 0);

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  // ── Rejecting the bad frames ──────────────────────────────────────────────
  // Most of a cloudy night is not a judgment call, so the obvious part of the queue clears in one
  // step, from here for every night or from a row for one. It always asks first, says nothing is
  // deleted, and leaves an Undo in the status line until the next action.
  const [confirming, setConfirming] = useState<{ dates: string[]; paths: string[] } | null>(null);
  const { rejecting, outcome, reject, undo: undoReject } = useRejectBadFrames(objectId);
  const badOf = (date: string) => queues.get(date)?.badToDecide ?? [];
  const allBad = useMemo(() => dated.flatMap(n => queues.get(n.date)?.badToDecide ?? []), [dated, queues]);

  const rejectBad = async () => {
    if (!confirming) return;
    const { paths } = confirming;
    setConfirming(null);
    await reject(paths);
  };

  const cutToggle = dated.length > 0 && !ungraded ? (
    <div role="group" aria-label={t('objectMedia.sets.cutLabel')} className={`inline-flex rounded-lg p-0.5 ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}>
      {(['night', 'setting'] as const).map(value => (
        <button
          key={value}
          type="button"
          aria-pressed={cut === value}
          onClick={() => setCut(value)}
          className={`rounded-lg px-2.5 py-1 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
            cut === value
              ? isDark ? 'bg-slate-950 text-slate-100 shadow-sm' : 'bg-white text-slate-900 shadow-sm'
              : isDark ? 'text-slate-400 hover:text-slate-200' : 'text-slate-500 hover:text-slate-700'
          }`}
        >
          {t(`objectMedia.sets.cut.${value}`)}
        </button>
      ))}
    </div>
  ) : null;

  if (cut === 'setting') {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-end gap-2">{cutToggle}</div>
        <SubframeSets objectId={objectId} objectName={objectName} dates={dates} isAdmin={isAdmin} onFramesDeleted={onFramesDeleted} />
      </div>
    );
  }

  const quietDanger = `inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-medium ring-1 ring-inset transition disabled:opacity-50 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
    isDark ? 'text-red-300 ring-red-500/30 hover:bg-red-500/10' : 'text-red-700 ring-red-200 hover:bg-red-50'
  }`;
  return (
    <div className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p role="status" className={`flex items-center gap-1.5 text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          {!settled ? (
            <>
              <Loader2 className={`h-3.5 w-3.5 animate-spin ${muted}`} aria-hidden="true" />
              {t('objectMedia.nightIndex.checking', { done: loaded, total: dated.length })}
            </>
          ) : ungraded ? (
            tFrames('observationDetail.frameReview.notGraded')
          ) : allDone ? (
            <>
              <CheckCircle2 className={`h-3.5 w-3.5 ${isDark ? 'text-emerald-400' : 'text-emerald-600'}`} aria-hidden="true" />
              {t('objectMedia.nightIndex.allDone', { count: dated.length })}
            </>
          ) : toDecide > 0 ? (
            t('objectMedia.nightIndex.title', {
              frames: formatNumber(frameCount), nights: dated.length, toDecide: formatNumber(toDecide),
            })
          ) : (
            // Nothing queued, but not every frame has been read: say the measurement is what is
            // missing rather than call the object decided.
            t('objectMedia.nightIndex.incomplete', {
              frames: formatNumber(frameCount), nights: dated.length, measured: formatNumber(measured),
            })
          )}
        </p>
        <div className="flex flex-wrap items-center gap-2">
          {cutToggle}
          {dated.length > 1 && (
            <button
              type="button"
              onClick={() => onOldestFirstChange(!oldestFirst)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-xs font-medium transition focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
                isDark ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-200' : 'text-slate-500 hover:bg-slate-100 hover:text-slate-700'
              }`}
            >
              <ArrowUpDown className="h-3.5 w-3.5" aria-hidden="true" />
              {t(`objectMedia.sort.${oldestFirst ? 'oldest' : 'newest'}`)}
            </button>
          )}
          {isAdmin && settled && allBad.length > 0 && (
            <button
              type="button"
              disabled={rejecting}
              onClick={() => setConfirming({ dates: dated.map(n => n.date), paths: allBad })}
              title={t('objectMedia.nightIndex.rejectAllTitle')}
              className={quietDanger}
            >
              <Ban className="h-3.5 w-3.5" aria-hidden="true" />
              {t('objectMedia.nightIndex.rejectAll', { count: allBad.length })}
            </button>
          )}
        </div>
      </div>

      {outcome && (
        <p role="status" aria-live="polite" className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-xs ${
          isDark ? 'border-slate-800 text-slate-300' : 'border-slate-200 text-slate-600'
        }`}>
          <span>{outcome.text}</span>
          {outcome.undo && (
            <button
              type="button"
              disabled={rejecting}
              onClick={() => void undoReject()}
              className={`font-medium underline-offset-2 hover:underline disabled:opacity-50 ${isDark ? 'text-accent-400' : 'text-accent-700'}`}
            >
              {t('objectMedia.nightIndex.undo')}
            </button>
          )}
        </p>
      )}

      <ul className={`divide-y overflow-hidden rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-200 border-slate-200'}`}>
        {nights.map(night => {
          const bad = night.date ? badOf(night.date) : [];
          return (
            <NightRow
              key={night.key}
              night={night}
              queue={night.date ? queues.get(night.date) : undefined}
              failed={!!night.date && failedDates.has(night.date)}
              onOpen={onOpen}
              onRejectBad={isAdmin && night.date && bad.length > 0
                ? () => setConfirming({ dates: [night.date as string], paths: bad })
                : undefined}
              rejecting={rejecting}
              dangerClass={quietDanger}
            />
          );
        })}
      </ul>

      {confirming && (
        <ConfirmModal
          title={t('objectMedia.nightIndex.rejectConfirmTitle', { count: confirming.paths.length })}
          message={t('objectMedia.nightIndex.rejectConfirmMessage', { count: confirming.dates.length, nights: confirming.dates.length })}
          confirmLabel={t('objectMedia.nightIndex.rejectConfirm', { count: confirming.paths.length })}
          onCancel={() => setConfirming(null)}
          onConfirm={() => void rejectBad()}
        />
      )}
    </div>
  );
}

function NightRow({ night, queue, failed, onOpen, onRejectBad, rejecting, dangerClass }: {
  night: MediaGroup;
  queue: ReturnType<typeof queueOf> | undefined;
  failed?: boolean;
  onOpen: (date: string) => void;
  /** Set when an administrator can reject this night's undecided bad frames. */
  onRejectBad?: () => void;
  rejecting: boolean;
  dangerClass: string;
}) {
  const { t } = useTranslation('library');
  const { isDark, isNight } = useTheme();
  const sun = useSunWording();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const date = night.date;
  const open = () => { if (date) onOpen(date); };

  const meta = [
    night.exposure
      ? t('objectMedia.group.framesExposure', { count: night.frames, exposure: night.exposure })
      : t('objectMedia.group.frames', { count: night.frames }),
    night.integrationSec && (queue?.graded ?? true) ? t('objectMedia.group.integration', { time: formatDuration(night.integrationSec) }) : null,
  ].filter(Boolean).join(' · ');
  const title = date
    ? formatDate(new Date(`${date}T12:00:00`), { weekday: 'short', year: 'numeric', month: 'long', day: 'numeric' })
    : t('objectMedia.group.noNight', sun);
  const focusRing = 'focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500';
  const openLabel = (
    <span className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${isDark ? 'text-accent-400' : 'text-accent-600'}`}>
      {t('objectMedia.subNights.open')}
      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
    </span>
  );

  return (
    <li className={`flex items-center ${isDark ? 'hover:bg-slate-800/60' : 'hover:bg-slate-50'}`}>
      {/* The row opens the night. The reject button cannot sit inside that button (a button in a
          button), so the row is three siblings: the main target, the reject button, and a second
          copy of the arrow label that opens the night too and is left out of the tab order. */}
      <button
        type="button"
        disabled={!date}
        onClick={open}
        className={`flex min-w-0 flex-1 items-center gap-3 py-3 pl-4 text-left transition ${focusRing} ${onRejectBad ? 'pr-2' : 'pr-4'}`}
      >
        {night.telescope && (
          <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: nightSafeColor(night.telescope.color, isNight) }} />
        )}
        <span className="min-w-0 flex-1">
          <span className={`block truncate text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{title}</span>
          <span className={`block truncate text-xs ${muted}`}>
            {[night.telescope?.name, meta].filter(Boolean).join(' · ')}
          </span>
        </span>
        {date && <NightQueueChip queue={queue} failed={failed} />}
        {!onRejectBad && openLabel}
      </button>
      {onRejectBad && (
        <>
          <button
            type="button"
            disabled={rejecting}
            onClick={onRejectBad}
            title={t('objectMedia.nightIndex.rejectNightTitle')}
            className={`${dangerClass} mr-3 shrink-0`}
          >
            <Ban className="h-3.5 w-3.5" aria-hidden="true" />
            {t('objectMedia.nightIndex.rejectNight', { count: queue?.badToDecide.length ?? 0 })}
          </button>
          <button
            type="button"
            tabIndex={-1}
            aria-hidden="true"
            onClick={open}
            className={`self-stretch pr-4 ${focusRing}`}
          >
            {openLabel}
          </button>
        </>
      )}
    </li>
  );
}

/**
 * One night's queue for a caller that already knows the date but not the report, such as the Nights
 * tab's quality column. It never starts measuring: it reads what is stored, and nothing more.
 */
export function NightQuality({ objectId, date }: { objectId: string; date: string }) {
  const [seen, setSeen] = useState(false);
  const observe = useCallback((element: HTMLSpanElement | null) => {
    if (!element || seen) return;
    if (typeof IntersectionObserver === 'undefined') { setSeen(true); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { setSeen(true); io.disconnect(); }
    }, { rootMargin: '200px 0px' });
    io.observe(element);
  }, [seen]);
  const query = useFrameNights(objectId, [date], seen);
  const night = query.data?.nights[0];
  const data = night && !('error' in night) ? night : undefined;
  return (
    <span ref={observe} className="inline-flex">
      <NightQueueChip queue={data ? queueOf(data) : undefined} />
    </span>
  );
}
