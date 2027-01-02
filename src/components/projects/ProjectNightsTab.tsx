import { Fragment, useMemo, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import SunCalc from 'suncalc';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown, EyeOff, Image as ImageIcon, List, Moon, Plus, Rows3 } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useSyncSubframes } from '../../contexts/SyncSubframesContext';
import type { ProjectDetail, ProjectNight } from '../../lib/api/projects';
import { formatDuration } from '../../lib/captureMetrics';
import { getLibrarySessions } from '../../lib/api/library';
import { formatDate } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { FrameReview } from '../frameReview/FrameReview';
import { NightFrameReview } from '../frameReview/NightFrameReview';
import { queueOf, type NightQueue } from '../../lib/frameReview/logic';
import { reviewStateOf, useFrameNights } from '../../lib/frameReview/useFrameNights';
import { ProjectReviewBar } from './ProjectReviewBar';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { Modal } from '../ui/Modal';
import { textLinkClass } from '../ui/buttonClass';
import { useBuiltInTools } from '../../hooks/useBuiltInTools';
import { FrameMoreMenu, type FrameMoreItem } from '../frameReview/FrameMoreMenu';

interface Props {
  project: ProjectDetail;
  isAdmin: boolean;
  pending: boolean;
  onSetNights: (dates: string[], included: boolean) => void;
  onIncludeNewNights: (on: boolean) => void;
  onFramesChanged: () => void;
  /** Left out, with `onExport`, for captures that are never stacked. */
  onStack?: (dates: string[]) => void;
  onExport?: (dates: string[]) => void;
  /** The night whose frames are open. */
  openDate: string | null;
  onOpenDate: (date: string | null) => void;
  /** A night the header asked to review: its viewer opens once its frames are in. */
  reviewDate: string | null;
  onReviewDate: (date: string | null) => void;
  /** The line under the tabs, across both of the page's columns, where the list of all frames draws its controls. */
  toolbarSlot: HTMLElement | null;
  /** Every night's frames in one list, in place of the nights. */
  allFrames: boolean;
  onAllFrames: (on: boolean) => void;
  /** The header asked to review what is left while every night is listed. */
  reviewAll: boolean;
  onReviewAllStarted: () => void;
}

/** The project's nights, each opening the same frame review as the object page. */
export function ProjectNightsTab({ project, isAdmin, pending, onSetNights, onIncludeNewNights, onFramesChanged, onStack, onExport, openDate, onOpenDate, reviewDate, onReviewDate, toolbarSlot, allFrames, onAllFrames, reviewAll, onReviewAllStarted }: Props) {
  const { t } = useTranslation('projects');
  const { stacking } = useBuiltInTools();
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const { openObjectSync } = useSyncSubframes();
  const [adding, setAdding] = useState(false);
  // A line under each night's heading, where its open frame review draws Review, Reject and its menu, so a night has one row of controls.
  const [slots, setSlots] = useState<Record<string, HTMLElement | null>>({});
  // Kept when the heading closes: a closed night draws nothing into it, and opening makes a new one.
  const slotRef = (date: string) => (el: HTMLElement | null) => {
    if (el) setSlots(now => (now[date] === el ? now : { ...now, [date]: el }));
  };
  /** Where the list of all frames draws its buttons: the tab's own row, so there is one row of controls. */
  const [listSlot, setListSlot] = useState<HTMLElement | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // What the telescope stacked each night, for a small picture on its row.
  const sessions = useQuery({ queryKey: ['library-sessions', project.objectId], queryFn: () => getLibrarySessions(project.objectId) });
  const pictureOf = (date: string) => sessions.data?.find(s => s.date === date && s.hasPicture !== false)?.thumbnailUrl;
  /** How lit the Moon was around that night's midnight, in percent. */
  const moonOf = (date: string) => Math.round(SunCalc.getMoonIllumination(new Date(dateFromKey(date).getTime() + 12 * 3_600_000)).fraction * 100);

  const included = project.objectNights.filter(n => n.included);
  const others = project.objectNights.filter(n => !n.included);
  const withSubs = included.filter(n => n.subFrames > 0).sort((a, b) => b.date.localeCompare(a.date));
  const reviewDates = useMemo(
    () => project.objectNights.filter(n => n.included && n.subFrames > 0).map(n => n.date).sort((a, b) => b.localeCompare(a)),
    [project.objectNights],
  );
  const missing = included.filter(n => n.subFrames === 0).length;
  // The header says when no night is stacked; a row only has to say so while other nights are.
  const someStacked = included.some(n => n.pictured);
  const queueQuery = useFrameNights(project.objectId, reviewDates, reviewDates.length > 0, false);
  // A failed reload keeps the last answer; counts that may no longer be true are not shown as if they were.
  const answers = queueQuery.isError ? undefined : queueQuery.data?.nights;
  const queues = new Map<string, NightQueue>();
  for (const night of answers ?? []) {
    if (!('error' in night)) queues.set(night.date, queueOf(night));
  }
  // The request failing as a whole leaves every night unread.
  const unread = queueQuery.isError ? reviewDates.length : (answers ?? []).filter(night => 'error' in night).length;
  const review = (date: string) => { onOpenDate(date); onReviewDate(date); };
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const line = isDark ? 'border-slate-800' : 'border-slate-200';
  const nightLabel = (date: string) => formatDate(dateFromKey(date), { day: 'numeric', month: 'short', year: 'numeric' });
  /** What was shot, and, when only part of it is on the server, how much of it can be stacked. */
  const facts = (n: ProjectNight): ReactNode[] => {
    const allHere = n.subFrames >= n.frames && n.subFrameSec >= n.exposureSec;
    const subs = t('subs', { count: n.subFrames });
    return [
      allHere ? (n.subFrames > 0 ? subs : '') : t('framesShot', { count: n.frames }),
      n.filters.join(', '),
      n.exposureSec > 0 ? <span className="whitespace-nowrap">{formatDuration(n.exposureSec)}</span> : '',
      n.subFrames === 0 || allHere ? ''
        : n.subFrameSec > 0 ? t('detail.onServer', { frames: subs, time: formatDuration(n.subFrameSec) }) : t('detail.framesOnServer', { frames: subs }),
    ].filter(Boolean);
  };
  /** The same, for the columns of a wide page: the count on its own, and where the files are beside the filter. */
  const columnNote = (n: ProjectNight) => {
    if (n.subFrames === 0) return t('detail.noSubs');
    if (n.subFrames >= n.frames && n.subFrameSec >= n.exposureSec) return '';
    const subs = t('subs', { count: n.subFrames });
    return n.subFrameSec > 0 ? t('detail.onServer', { frames: subs, time: formatDuration(n.subFrameSec) }) : t('detail.framesOnServer', { frames: subs });
  };
  const joined = (parts: ReactNode[]) => parts.map((part, i) => <Fragment key={i}>{i > 0 && ' · '}{part}</Fragment>);

  const closeAdd = () => { setAdding(false); setPicked(new Set()); };

  const toolbar = (
    <ProjectReviewBar
      objectId={project.objectId}
      dates={reviewDates}
      subFrames={withSubs.reduce((sum, n) => sum + n.subFrames, 0)}
      queues={queues}
      failed={unread}
      state={reviewStateOf(answers, reviewDates.length)}
      isAdmin={isAdmin}
      listed={allFrames}
    >
      {allFrames && <div ref={setListSlot} />}
      {reviewDates.length > 1 && (
        <Button variant={allFrames ? 'secondary' : 'ghost'} size="sm" onClick={() => onAllFrames(!allFrames)}>
          {allFrames ? <Rows3 className="h-4 w-4" /> : <List className="h-4 w-4" />}
          {allFrames ? t('detail.reviewAll.close') : t('detail.reviewAll.open')}
        </Button>
      )}
      {isAdmin && !allFrames && (
        <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
          <Plus className="h-4 w-4" />
          {t('detail.addNights')}
        </Button>
      )}
    </ProjectReviewBar>
  );

  if (allFrames && reviewDates.length > 1) {
    return (
      <>
        {toolbarSlot && createPortal(toolbar, toolbarSlot)}
        <FrameReview
          objectId={project.objectId}
          objectName={project.objectName}
          date=""
          dates={reviewDates}
          variant="embedded"
          headerSlot={listSlot}
          autoReview={reviewAll}
          onAutoReviewStarted={onReviewAllStarted}
          isAdmin={isAdmin}
          onFramesDeleted={onFramesChanged}
        />
      </>
    );
  }

  /** Every row takes its columns from the list, so the figures line up from night to night. The first
   *  is the picture and the row's own padding, which a subgrid takes out of it. */
  const columns = `grid grid-cols-[5rem_minmax(0,1fr)_auto] gap-x-3 xl:gap-x-5 ${someStacked
    ? 'xl:grid-cols-[5rem_minmax(0,2fr)_minmax(max-content,.7fr)_minmax(max-content,.7fr)_minmax(max-content,.6fr)_minmax(max-content,1fr)_auto]'
    : 'xl:grid-cols-[5rem_minmax(0,2fr)_minmax(max-content,.7fr)_minmax(max-content,.7fr)_minmax(max-content,.6fr)_auto]'}`;
  const cell = 'hidden text-sm tabular-nums xl:block';
  const pictureLabel = (n: ProjectNight) =>
    n.pictured ? t(stacking ? 'detail.stacked' : 'detail.hasPicture') : t(stacking ? 'detail.notStacked' : 'detail.noPicture');
  const pictureColor = (n: ProjectNight) => (n.pictured ? (isDark ? 'text-emerald-400' : 'text-emerald-700') : quiet);

  return (
    <>
      {/* Clipped, not hidden: a scroll container here would unstick the open night's table heading. */}
      <section className={`overflow-clip rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
        <div className="py-2.5 pl-4 pr-2.5">{toolbar}</div>
        {included.length === 0 && <p className={`border-t px-4 py-3 text-sm ${line} ${quiet}`}>{t('detail.noNights')}</p>}
        {included.length > 0 && (
          <div className={columns}>
            {/* Read out with each figure instead, so these are for the eye only. */}
            <div aria-hidden="true" className={`col-span-full hidden grid-cols-subgrid border-t px-4 py-1.5 text-xs xl:grid ${line} ${quiet}`}>
              <span className="col-span-2">{t('columns.night')}</span>
              <span>{t('columns.frames')}</span>
              <span>{t('columns.time')}</span>
              <span>{t('columns.moon')}</span>
              {someStacked && <span>{t(stacking ? 'columns.stack' : 'columns.picture')}</span>}
            </div>
            <ul className="col-span-full grid grid-cols-subgrid">
              {included.map(n => {
                const open = openDate === n.date;
                const toDecide = queues.get(n.date)?.toDecide ?? 0;
                const nextDate = reviewDates.find(d => d !== n.date && (queues.get(d)?.toDecide ?? 0) > 0);
                const leaveOut: FrameMoreItem = {
                  id: 'leave-out',
                  label: t('detail.leaveOutLabel', { date: nightLabel(n.date) }),
                  icon: EyeOff,
                  disabled: pending,
                  onSelect: () => onSetNights([n.date], false),
                };
                return (
                  <li key={n.date} className={`col-span-full grid grid-cols-subgrid border-t ${line}`} data-testid={`project-night-${n.date}`}>
                    <div className={`relative col-span-full grid grid-cols-subgrid items-center py-2 pl-4 pr-2.5 ${
                      n.subFrames > 0 ? `transition ${isDark ? 'hover:bg-slate-800/40' : 'hover:bg-slate-50'}` : ''
                    }`}>
                      {/* The whole heading opens the night's frames; the picture and the menu sit above it. */}
                      {n.subFrames > 0 && (
                        <button
                          type="button"
                          aria-expanded={open}
                          aria-label={`${open ? t('detail.hideFrames') : t('detail.review')}: ${nightLabel(n.date)}`}
                          onClick={() => onOpenDate(open ? null : n.date)}
                          className="absolute inset-0 focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500"
                        />
                      )}
                      <Link
                        to={`/observations/${encodeURIComponent(project.objectId)}/${n.date}`}
                        aria-label={t('detail.openNight', { date: nightLabel(n.date) })}
                        className={`relative z-10 flex h-11 w-16 items-center justify-center overflow-hidden rounded-lg hover:ring-2 hover:ring-accent-500 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`}
                      >
                        {pictureOf(n.date)
                          ? <img src={pictureOf(n.date)} alt="" loading="lazy" className="h-full w-full object-cover" />
                          : <ImageIcon className={`h-5 w-5 ${quiet}`} aria-hidden="true" />}
                      </Link>
                      <div className="min-w-0">
                        <p className="text-sm font-medium tabular-nums">{nightLabel(n.date)}</p>
                        {/* One line under the date, until there is room for columns. */}
                        <p className={`text-xs tabular-nums xl:hidden ${quiet}`}>
                          {joined([
                            ...facts(n),
                            <span className="whitespace-nowrap">
                              <Moon className="mr-1 inline h-3 w-3 align-[-1px]" aria-hidden="true" />
                              <span className="sm:hidden">{moonOf(n.date)}%</span>
                              <span className="hidden sm:inline">{t('detail.moon', { percent: moonOf(n.date) })}</span>
                            </span>,
                            ...(n.pictured || (n.subFrames > 0 && someStacked) ? [<span className={pictureColor(n)}>{pictureLabel(n)}</span>] : []),
                            ...(n.subFrames === 0 ? [
                              <>
                                <span className="sm:hidden">{t('detail.noSubsShort')}</span>
                                <span className="hidden sm:inline">{t('detail.noSubs')}</span>
                              </>,
                            ] : []),
                          ])}
                        </p>
                        <p className={`hidden text-xs tabular-nums xl:block ${quiet}`}>{[n.filters.join(', '), columnNote(n)].filter(Boolean).join(' · ')}</p>
                      </div>
                      <p className={cell}><span className="sr-only">{t('columns.frames')} </span>{n.subFrames >= n.frames ? n.subFrames : n.frames}</p>
                      <p className={cell}><span className="sr-only">{t('columns.time')} </span>{n.exposureSec > 0 ? formatDuration(n.exposureSec) : ''}</p>
                      <p className={`${cell} ${quiet}`}><span className="sr-only">{t('columns.moon')} </span>{moonOf(n.date)}%</p>
                      {someStacked && (
                        <p className={`${cell} ${pictureColor(n)}`}>
                          {n.pictured && <Check className="mr-1 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />}
                          {pictureLabel(n)}
                        </p>
                      )}
                      <div className="flex items-center justify-end gap-2">
                        {/* Open, the night's own Review button and the filter above the list carry the count. */}
                        {toDecide > 0 && !open && (
                          <span className={`text-xs font-medium tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                            {t('detail.reviewAll.toDecide', { count: toDecide })}
                          </span>
                        )}
                        {n.subFrames > 0 && <ChevronDown aria-hidden="true" className={`h-4 w-4 shrink-0 transition-transform ${quiet} ${open ? 'rotate-180' : ''}`} />}
                        {/* Open, the frame review's own menu holds this entry too. */}
                        {isAdmin && !open && (
                          <div className="relative z-10">
                            <FrameMoreMenu label={t('detail.nightMenu', { date: nightLabel(n.date) })} items={[leaveOut]} bare />
                          </div>
                        )}
                      </div>
                    </div>
                    {/* No width of its own, or the table of frames would widen the columns above it. */}
                    {open && (
                      <div className="col-span-full w-0 min-w-full space-y-2 px-4 pb-4 pt-1">
                        {/* The night's frame review draws its buttons here, so the night has one row of controls. */}
                        <div className="relative" ref={slotRef(n.date)} />
                        <NightFrameReview
                          objectId={project.objectId}
                          objectName={project.objectName}
                          date={n.date}
                          inProject
                          headerSlot={slots[n.date] ?? null}
                          extraMenuItems={isAdmin ? [leaveOut] : []}
                          autoReview={reviewDate === n.date}
                          onAutoReviewStarted={() => onReviewDate(null)}
                          nextNight={nextDate ? { date: nextDate, toDecide: queues.get(nextDate)!.toDecide, onGo: () => review(nextDate) } : undefined}
                          isAdmin={isAdmin}
                          onFramesDeleted={onFramesChanged}
                          onExportForStacking={onExport && (() => onExport([n.date]))}
                          onStack={stacking && onStack ? () => onStack([n.date]) : undefined}
                        />
                      </div>
                    )}
                  </li>
                );
              })}
            </ul>
          </div>
        )}
        {isAdmin && (
          <div className={`flex flex-wrap items-center justify-between gap-x-6 gap-y-1 border-t px-4 py-2 text-xs ${line} ${quiet}`}>
            {missing > 0 && (
              <p>
                {t('detail.missingFrames', { count: missing })}{' '}
                <button type="button" onClick={() => openObjectSync(project.objectId)} className={`rounded-lg py-1 ${textLinkClass(isDark)}`}>{t('detail.fromTelescope')}</button>
              </p>
            )}
            <Checkbox className="sm:ml-auto" checked={project.includeNewNights} disabled={pending} onChange={onIncludeNewNights}>
              <span className="text-xs">{t('form.includeNew')}</span>
            </Checkbox>
          </div>
        )}
      </section>

      {adding && (
        <Modal
          isOpen
          onClose={closeAdd}
          title={t('detail.addNights')}
          className={`mx-4 flex max-h-[90vh] w-full max-w-md flex-col rounded-3xl border shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`}
        >
          <div className="min-h-0 space-y-3 overflow-y-auto p-6">
            <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-slate-100' : 'text-slate-900'}`}>{t('detail.addNights')}</h2>
            {others.length === 0 ? <p className={`text-sm ${quiet}`}>{t('detail.noOtherNights')}</p> : (
              <ul className={`rounded-xl border ${isDark ? 'border-slate-700' : 'border-slate-200'}`}>
                {others.map(n => (
                  <li key={n.date}>
                    <Checkbox
                      className="w-full rounded-lg px-3 py-2 tabular-nums"
                      checked={picked.has(n.date)}
                      onChange={() => {
                        const next = new Set(picked);
                        if (!next.delete(n.date)) next.add(n.date);
                        setPicked(next);
                      }}
                    >
                      <span className="flex min-w-0 flex-1 items-baseline gap-2">
                        <span>{nightLabel(n.date)}</span>
                        <span className={`text-xs ${quiet}`}>{joined([...facts(n), ...(n.subFrames === 0 ? [t('detail.noSubs')] : [])])}</span>
                      </span>
                    </Checkbox>
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" size="sm" onClick={() => { closeAdd(); openObjectSync(project.objectId); }}>{t('detail.fromTelescope')}</Button>
              <Button variant="secondary" size="sm" onClick={() => navigate('/library', { state: { openImport: true } })}>{t('detail.importFolder')}</Button>
            </div>
          </div>
          <div className={`flex justify-end gap-2 border-t px-6 py-4 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            <Button variant="ghost" onClick={closeAdd}>{t('form.cancel')}</Button>
            <Button disabled={picked.size === 0 || pending} onClick={() => { onSetNights([...picked], true); closeAdd(); }}>{t('addTo.add')}</Button>
          </div>
        </Modal>
      )}
    </>
  );
}
