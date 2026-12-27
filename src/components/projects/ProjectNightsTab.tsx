import { useState } from 'react';
import SunCalc from 'suncalc';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { ChevronRight, EyeOff, Image as ImageIcon, Moon, Plus } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { useSyncSubframes } from '../../contexts/SyncSubframesContext';
import type { ProjectDetail, ProjectNight } from '../../lib/api/projects';
import { formatDuration } from '../../lib/captureMetrics';
import { getLibrarySessions } from '../../lib/api/library';
import { formatDate } from '../../lib/formatLocale';
import { dateFromKey } from '../../lib/nightWindow';
import { NightFrameReview } from '../frameReview/NightFrameReview';
import { queueOf, type NightQueue } from '../../lib/frameReview/logic';
import { reviewStateOf, useFrameNights } from '../../lib/frameReview/useFrameNights';
import { ProjectReviewBar } from './ProjectReviewBar';
import { Button } from '../ui/Button';
import { Checkbox } from '../ui/Checkbox';
import { Modal } from '../ui/Modal';
import { FrameMoreMenu, type FrameMoreItem } from '../frameReview/FrameMoreMenu';

interface Props {
  project: ProjectDetail;
  isAdmin: boolean;
  pending: boolean;
  onSetNights: (dates: string[], included: boolean) => void;
  onIncludeNewNights: (on: boolean) => void;
  onFramesChanged: () => void;
  onStack: (dates: string[]) => void;
  onExport: (dates: string[]) => void;
}

/** The project's nights, each opening the same frame review as the object page. */
export function ProjectNightsTab({ project, isAdmin, pending, onSetNights, onIncludeNewNights, onFramesChanged, onStack, onExport }: Props) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const navigate = useNavigate();
  const { openObjectSync } = useSyncSubframes();
  const [openDate, setOpenDate] = useState<string | null>(null);
  // A night the review bar asked for: its viewer opens once its frames are in.
  const [reviewDate, setReviewDate] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  // Each night's heading, where its open frame review draws Review, Reject and its menu, so a night has one row of controls.
  const [slots, setSlots] = useState<Record<string, HTMLElement | null>>({});
  // Kept when the heading closes: a closed night draws nothing into it, and opening makes a new one.
  const slotRef = (date: string) => (el: HTMLElement | null) => {
    if (el) setSlots(now => (now[date] === el ? now : { ...now, [date]: el }));
  };
  const [picked, setPicked] = useState<Set<string>>(new Set());

  // What the telescope stacked each night, for a small picture on its row.
  const sessions = useQuery({ queryKey: ['library-sessions', project.objectId], queryFn: () => getLibrarySessions(project.objectId) });
  const pictureOf = (date: string) => sessions.data?.find(s => s.date === date && s.hasPicture !== false)?.thumbnailUrl;
  /** How lit the Moon was around that night's midnight, in percent. */
  const moonOf = (date: string) => Math.round(SunCalc.getMoonIllumination(new Date(dateFromKey(date).getTime() + 12 * 3_600_000)).fraction * 100);

  const included = project.objectNights.filter(n => n.included);
  const others = project.objectNights.filter(n => !n.included);
  const withSubs = included.filter(n => n.subFrames > 0).sort((a, b) => b.date.localeCompare(a.date));
  const reviewDates = withSubs.map(n => n.date);
  const missing = included.filter(n => n.subFrames === 0).length;
  const queueQuery = useFrameNights(project.objectId, reviewDates, reviewDates.length > 0, false);
  // A failed reload keeps the last answer; counts that may no longer be true are not shown as if they were.
  const answers = queueQuery.isError ? undefined : queueQuery.data?.nights;
  const queues = new Map<string, NightQueue>();
  for (const night of answers ?? []) {
    if (!('error' in night)) queues.set(night.date, queueOf(night));
  }
  // The request failing as a whole leaves every night unread.
  const unread = queueQuery.isError ? reviewDates.length : (answers ?? []).filter(night => 'error' in night).length;
  const review = (date: string) => { setOpenDate(date); setReviewDate(date); };
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const surface = `rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`;
  const nightLabel = (date: string) => formatDate(dateFromKey(date), { day: 'numeric', month: 'short', year: 'numeric' });
  const facts = (n: ProjectNight) => [
    n.subFrames > 0 ? t('subs', { count: n.subFrames }) : t('detail.noSubs'),
    n.filters.join(', '),
    n.exposureSec > 0 ? formatDuration(n.exposureSec) : '',
  ].filter(Boolean).join(' · ');

  const closeAdd = () => { setAdding(false); setPicked(new Set()); };

  return (
    <div className="space-y-3">
      {isAdmin && (
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <Button variant="secondary" size="sm" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            {t('detail.addNights')}
          </Button>
          <Checkbox checked={project.includeNewNights} disabled={pending} onChange={onIncludeNewNights}>
            <span>{t('form.includeNew')}</span>
          </Checkbox>
          {/* Nights the server does not have, on the row of the other ways to change which nights the project holds. */}
          {withSubs.length > 0 && missing > 0 && (
            <div className="ml-auto flex flex-wrap items-center gap-x-3 gap-y-2">
              <p className={`text-sm ${quiet}`}>{t('detail.missingFrames', { count: missing })}</p>
              <Button variant="secondary" size="sm" onClick={() => openObjectSync(project.objectId)}>{t('detail.fromTelescope')}</Button>
            </div>
          )}
        </div>
      )}

      <ProjectReviewBar
        objectId={project.objectId}
        dates={reviewDates}
        subFrames={withSubs.reduce((sum, n) => sum + n.subFrames, 0)}
        queues={queues}
        failed={unread}
        state={reviewStateOf(answers, reviewDates.length)}
        isAdmin={isAdmin}
        onReview={review}
      />

      {included.length === 0 && <p className={`text-sm ${quiet}`}>{t('detail.noNights')}</p>}
      <ul className="space-y-2">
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
            <li key={n.date} className={surface} data-testid={`project-night-${n.date}`}>
              <div className="flex flex-col gap-2 p-3 sm:flex-row sm:items-center sm:gap-3">
                <div className="flex min-w-0 flex-1 items-center gap-3">
                  <div className={`flex h-14 w-20 shrink-0 items-center justify-center overflow-hidden rounded-lg ${isDark ? 'bg-slate-950' : 'bg-slate-100'}`}>
                    {pictureOf(n.date)
                      ? <img src={pictureOf(n.date)} alt="" loading="lazy" className="h-full w-full object-cover" />
                      : <ImageIcon className={`h-5 w-5 ${quiet}`} aria-hidden="true" />}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-medium tabular-nums">{nightLabel(n.date)}</p>
                    <p className={`text-xs tabular-nums ${quiet}`}>
                      {facts(n)}
                      {(n.subFrames > 0 || n.pictured) && (
                        <>
                          {' · '}
                          <span className={n.pictured ? (isDark ? 'text-emerald-400' : 'text-emerald-700') : ''}>
                            {n.pictured ? t('detail.stacked') : t('detail.notStacked')}
                          </span>
                        </>
                      )}
                    </p>
                    <p className={`flex items-center gap-1 text-xs tabular-nums ${quiet}`}>
                      <Moon className="h-3 w-3" aria-hidden="true" />
                      {t('detail.moon', { percent: moonOf(n.date) })}
                    </p>
                  </div>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {/* Open, the night's frame review draws its buttons here, in the heading, so the night has one row of controls. */}
                  {open && <div ref={slotRef(n.date)} />}
                  {/* Open, the card's own Review button and the filter above the list carry the count. */}
                  {toDecide > 0 && !open && (
                    <span className={`text-xs font-medium tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                      {t('detail.reviewAll.toDecide', { count: toDecide })}
                    </span>
                  )}
                  {n.subFrames > 0 ? (
                    <Button variant="secondary" size="sm" aria-expanded={open} onClick={() => setOpenDate(open ? null : n.date)}>
                      <ChevronRight className={`h-4 w-4 transition-transform ${open ? 'rotate-90' : ''}`} />
                      {open ? t('detail.hideFrames') : t('detail.review')}
                    </Button>
                  ) : isAdmin && withSubs.length === 0 && (
                    // With no night on the server the bar above is not shown, so each row still offers the way in.
                    <Button variant="secondary" size="sm" onClick={() => openObjectSync(project.objectId)}>{t('detail.fromTelescope')}</Button>
                  )}
                  {/* Open, the frame review's own menu holds this entry too. */}
                  {isAdmin && !open && (
                    <FrameMoreMenu label={t('detail.nightMenu', { date: nightLabel(n.date) })} items={[leaveOut]} />
                  )}
                </div>
              </div>
              {open && (
                <div className="px-3 pb-3">
                  <NightFrameReview
                    objectId={project.objectId}
                    objectName={project.objectName}
                    date={n.date}
                    inProject
                    headerSlot={slots[n.date] ?? null}
                    extraMenuItems={isAdmin ? [leaveOut] : []}
                    autoReview={reviewDate === n.date}
                    onAutoReviewStarted={() => setReviewDate(null)}
                    nextNight={nextDate ? { date: nextDate, toDecide: queues.get(nextDate)!.toDecide, onGo: () => review(nextDate) } : undefined}
                    isAdmin={isAdmin}
                    onFramesDeleted={onFramesChanged}
                    onExportForStacking={() => onExport([n.date])}
                    onStack={() => onStack([n.date])}
                  />
                </div>
              )}
            </li>
          );
        })}
      </ul>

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
                        <span className={`text-xs ${quiet}`}>{facts(n)}</span>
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
    </div>
  );
}
