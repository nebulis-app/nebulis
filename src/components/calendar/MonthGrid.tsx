/**
 * One month of observing nights.
 *
 * Two things changed from the version this replaces. The grid always drew six
 * rows, so most months ended on a full row of grayed-out padding that was
 * taller than anything it contained; the trailing row is now dropped when it
 * holds no day of the month. And an entry is now the object's own thumbnail
 * next to its name, which is what makes a month scannable: you recognize a
 * night by the picture you got, not by reading four short words.
 *
 * The month stepper, the month/year picker and the way back to today live in
 * the toolbar above the grid (see ObservationsToolbar). This component just draws the month it is given.
 */
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarOff, Clock, Layers, NotebookPen } from 'lucide-react';
import type { ObservationSummary } from '../../lib/api/observations';
import type { TelescopeProfile } from '../../lib/api/telescopes';
import type { DayPlan } from '../../lib/planNights';
import { PlanResultInline, PlannedNightEntry } from './PlanNightBadges';
import { useMediaQuery } from '../../hooks/useMediaQuery';
import { formatDate, weekdayLabels, weekStartsOn } from '../../lib/formatLocale';
import { nightSafeColor } from '../../lib/nightSafeColor';
import { observationEntryLabel } from '../../lib/observationDisplay';
import { fitMonth, splitDay, type MonthFit } from '../../lib/monthGridFit';

/** Kept free under the grid when the page's own bottom padding cannot be read. */
const BOTTOM_BUFFER = 48;

export interface CalendarDay {
  date: string;
  day: number;
  isCurrentMonth: boolean;
}

interface Props {
  days: CalendarDay[];
  observationsByDate: Map<string, ObservationSummary[]>;
  /** Plan vs actual per night (Planner blocks), when available. */
  planByDate?: Map<string, DayPlan>;
  monthLabel: string;
  /** `YYYY-MM-DD`. */
  today: string;
  /** Offered when this month is empty but the record is not. */
  nearestDate: string | null;
  onGoToNearest: () => void;

  telescopeById: Map<string, TelescopeProfile>;
  /** Mark each entry with its telescope's color. Only worth it when the month has more than one. */
  showTelescopeDots: boolean;
  formatTime: (timestamp: string) => string;

  /** Reports how many entries each cell shows, so the "+N more" popup lists
   *  exactly the rest. */
  onVisiblePerDayChange?: (count: number) => void;
  onExpandDay: (date: string, rect: DOMRect) => void;
  onEntryHoverEnter: (obs: ObservationSummary, target: HTMLElement) => void;
  onEntryHoverLeave: () => void;
  onEntryClick: () => void;

  isDark: boolean;
  isNight: boolean;
  isSpace: boolean;
  accentText: string;
}

/** Weekday header labels in Sunday-first order rotated to start on the
 *  active locale's first day of the week, matching the day grid `days` is
 *  built in (ObservationsCalendar.tsx computes its padding with the same
 *  weekStartsOn() so the two never disagree on which column is which). */
function localeWeekdayHeaders(): string[] {
  const labels = weekdayLabels();
  const start = weekStartsOn();
  return [...labels.slice(start), ...labels.slice(0, start)];
}

export function MonthGrid({
  days, observationsByDate, planByDate, monthLabel, today, nearestDate, onGoToNearest,
  telescopeById, showTelescopeDots, formatTime,
  onVisiblePerDayChange, onExpandDay, onEntryHoverEnter, onEntryHoverLeave, onEntryClick,
  isDark, isNight, isSpace, accentText,
}: Props) {
  const { t } = useTranslation('observations');
  const { t: tl } = useTranslation('library');
  // Six rows are generated so every month has the same maximum, but a month
  // that fits in five leaves the last one entirely outside itself. Rendering it
  // added a row of empty cells taller than most weeks' content.
  const weeks: CalendarDay[][] = [];
  for (let i = 0; i < days.length; i += 7) weeks.push(days.slice(i, i + 7));
  while (weeks.length > 1 && weeks[weeks.length - 1].every(d => !d.isCurrentMonth)) weeks.pop();
  const visibleDays = weeks.flat();

  const monthHasObservations = visibleDays.some(
    d => d.isCurrentMonth && (observationsByDate.get(d.date)?.length ?? 0) > 0,
  );

  // Rendered, not just hidden with a breakpoint class. The two layouts hold the
  // same entries, so shipping both puts every observation in the document
  // twice: announced twice by a screen reader, and every thumbnail requested
  // twice. `md` matches the Tailwind breakpoint the grid used to appear at.
  const asAgenda = useMediaQuery('(max-width: 767px)');
  const weekdayHeaders = localeWeekdayHeaders();
  // The month is sized to the viewport so it fits without scrolling: rows
  // share the height left below the grid's top edge, and what an entry shows
  // and how many fit follow from the row height (lib/monthGridFit.ts).
  const cellsRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState<MonthFit | null>(null);
  const weekCount = weeks.length;
  useLayoutEffect(() => {
    const measure = () => {
      const el = cellsRef.current;
      if (!el) { setFit(null); return; }
      const top = el.getBoundingClientRect().top + window.scrollY;
      const rootPx = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
      // The page's own bottom padding, plus 2 for the card's border.
      const main = el.closest('main');
      const below = main ? parseFloat(getComputedStyle(main).paddingBottom) + 2 : BOTTOM_BUFFER;
      const next = fitMonth(window.innerHeight - top - below, weekCount, rootPx);
      setFit(prev => (prev && prev.height === next.height && prev.perDay === next.perDay && prev.compact === next.compact ? prev : next));
    };
    measure();
    window.addEventListener('resize', measure);
    const ro = new ResizeObserver(measure);
    // Anything above the grid changing height moves its top edge. Every ancestor is watched, because the body is at
    // least as tall as the window and so does not always change with them.
    for (let node = cellsRef.current?.parentElement; node; node = node.parentElement) ro.observe(node);
    return () => { window.removeEventListener('resize', measure); ro.disconnect(); };
  }, [weekCount, asAgenda]);
  const visiblePerDay = fit?.perDay ?? 3;
  const compact = fit?.compact ?? false;
  useEffect(() => { onVisiblePerDayChange?.(visiblePerDay); }, [visiblePerDay, onVisiblePerDayChange]);

  return (
    // The page wraps this (and the toolbar above it) in one bordered card, so
    // the grid itself carries no card chrome.
    <div className="overflow-hidden">
      {/* Phones get the same month as a list. Seven columns at that width
          leaves about 50px a cell, which truncates every object name to
          nothing and leaves a row of thumbnails you cannot identify. The grid
          returns as soon as there is room for it to be readable. */}
      {asAgenda ? (
      <ol>
        {visibleDays
          .filter(d => d.isCurrentMonth && (
            (observationsByDate.get(d.date)?.length ?? 0) > 0
            || (planByDate?.get(d.date)?.unmatched.length ?? 0) > 0
          ))
          .map(day => {
            const dayObs = observationsByDate.get(day.date) ?? [];
            const dayPlan = planByDate?.get(day.date);
            const weekday = formatDate(new Date(`${day.date}T12:00:00`), { weekday: 'short' });
            const isToday = day.date === today;

            return (
              <li
                key={day.date}
                className={`flex gap-3 border-b p-3 last:border-b-0 ${
                  isDark ? 'border-slate-800' : 'border-slate-200'
                }`}
              >
                <div className="w-11 shrink-0 text-center">
                  <div className={`text-[0.625rem] font-medium uppercase tracking-wider ${
                    isDark ? 'text-slate-500' : 'text-slate-400'
                  }`}>
                    {weekday}
                  </div>
                  <div className={`font-display text-xl font-bold tabular-nums leading-tight ${
                    isToday ? accentText : isDark ? 'text-slate-200' : 'text-slate-800'
                  }`}>
                    {day.day}
                  </div>
                </div>

                <div className="min-w-0 flex-1 space-y-1.5">
                  {dayObs.map(obs => {
                    const scope = obs.telescopeId ? telescopeById.get(obs.telescopeId) : null;
                    const { name, mosaic } = observationEntryLabel(obs);
                    return (
                      <Link
                        key={obs.id}
                        to={`/observations/${encodeURIComponent(obs.objectId)}/${encodeURIComponent(obs.date)}`}
                        onClick={onEntryClick}
                        className={`flex items-center gap-2.5 rounded-xl p-2 transition ${
                          isDark ? 'bg-slate-800/60 active:bg-slate-800' : 'bg-slate-50 active:bg-slate-100'
                        }`}
                      >
                        <span className={`h-9 w-9 shrink-0 overflow-hidden rounded-lg ${
                          isDark ? 'bg-slate-900' : 'bg-slate-100'
                        }`}>
                          {obs.thumbnailUrl && (
                            <img
                              src={obs.thumbnailUrl}
                              alt=""
                              loading="lazy"
                              className="h-full w-full object-cover"
                              onError={e => {
                                if (e.target instanceof HTMLImageElement) e.target.style.display = 'none';
                              }}
                            />
                          )}
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            {showTelescopeDots && scope && (
                              <span
                                className="h-1.5 w-1.5 shrink-0 rounded-full"
                                style={{ backgroundColor: nightSafeColor(scope.color, isNight) }}
                                aria-hidden="true"
                              />
                            )}
                            <span className={`block truncate text-[0.8125rem] font-medium ${
                              isDark ? 'text-slate-100' : 'text-slate-800'
                            }`}>
                              {name}
                            </span>
                            {mosaic && <Layers className="h-3 w-3 shrink-0 text-slate-400" aria-label={tl('objectMedia.tile.mosaic')} />}
                            {obs.hasNotes && (
                              <NotebookPen
                                className="h-3 w-3 shrink-0 text-slate-400"
                                aria-label={t('monthGrid.hasSessionNotes')}
                              />
                            )}
                          </span>
                          <span className={`flex items-center gap-2 text-[0.6875rem] tabular-nums ${
                            isDark ? 'text-slate-400' : 'text-slate-500'
                          }`}>
                            {obs.startTime && (
                              <span className="inline-flex items-center gap-1">
                                <Clock className="h-2.5 w-2.5" />
                                {formatTime(obs.startTime)}
                              </span>
                            )}
                            {obs.fileCount > 0 && <span>{t('monthGrid.fileCount', { count: obs.fileCount })}</span>}
                            {dayPlan?.byObject.get(obs.objectId) && (
                              <PlanResultInline plan={dayPlan.byObject.get(obs.objectId)!} isDark={isDark} />
                            )}
                          </span>
                        </span>
                      </Link>
                    );
                  })}
                  {dayPlan?.unmatched.map(plan => (
                    <PlannedNightEntry key={plan.objectId} plan={plan} isDark={isDark} size="row" />
                  ))}
                </div>
              </li>
            );
          })}
      </ol>
      ) : (
      <>
      {/* Weekday headers */}
      <div className="grid grid-cols-7">
        {weekdayHeaders.map(day => (
          <div
            key={day}
            className={`border-b py-2.5 text-center text-[0.625rem] font-semibold uppercase tracking-[0.12em] ${
              isDark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-400'
            }`}
          >
            {day}
          </div>
        ))}
      </div>

      {/* Day cells */}
      <div
        ref={cellsRef}
        className="grid grid-cols-7"
        style={fit ? { height: fit.height, gridTemplateRows: `repeat(${weekCount}, minmax(0, 1fr))` } : undefined}
      >
        {visibleDays.map(day => {
          const dayObs = observationsByDate.get(day.date) ?? [];
          const isToday = day.date === today;
          const dayPlan = planByDate?.get(day.date);
          const shown = splitDay(dayObs, day.isCurrentMonth ? dayPlan?.unmatched ?? [] : [], visiblePerDay);
          const hiddenCount = shown.hiddenObservations.length + shown.hiddenPlans.length;

          return (
            <div
              key={day.date}
              className={`min-h-[96px] min-w-0 overflow-hidden border-b border-r p-1.5 transition-colors last:border-r-0 ${
                !day.isCurrentMonth
                  ? isDark ? 'border-slate-800 bg-slate-950' : 'border-slate-200 bg-slate-50'
                  : isDark ? 'border-slate-800' : 'border-slate-200'
              }`}
            >
              <div className="mb-1 flex items-center justify-between px-0.5">
                <span className={`text-xs font-medium tabular-nums ${
                  isToday
                    ? `${accentText} font-bold`
                    : !day.isCurrentMonth
                      ? isDark ? 'text-slate-500' : 'text-slate-400'
                      : isDark ? 'text-slate-300' : 'text-slate-600'
                }`}>
                  {day.day}
                </span>
                {isToday && (
                  <span className={`rounded-full px-1.5 py-px text-[0.625rem] font-semibold uppercase tracking-wider ${
                    isDark ? 'bg-accent-500/15 text-accent-400' : 'bg-accent-300 text-accent-700'
                  }`}>
                    {t('monthGrid.today')}
                  </span>
                )}
              </div>

              <div className={compact ? 'space-y-0.5' : 'space-y-1'}>
                {shown.observations.map(obs => {
                  const scope = obs.telescopeId ? telescopeById.get(obs.telescopeId) : null;
                  const { name, mosaic } = observationEntryLabel(obs);
                  return (
                    <Link
                      key={obs.id}
                      to={`/observations/${encodeURIComponent(obs.objectId)}/${encodeURIComponent(obs.date)}`}
                      title={[name, mosaic && tl('objectMedia.tile.mosaic'), obs.startTime && formatTime(obs.startTime), scope?.name].filter(Boolean).join(' · ')}
                      onMouseEnter={e => onEntryHoverEnter(obs, e.currentTarget)}
                      onMouseLeave={onEntryHoverLeave}
                      onClick={onEntryClick}
                      className={`flex items-center gap-1.5 rounded-lg transition ${compact ? 'h-5 overflow-hidden pr-1' : 'p-1'} ${
                        isNight
                          ? 'bg-red-950/30 hover:bg-red-950/50'
                          : isSpace
                            ? 'bg-violet-900/20 hover:bg-violet-900/30'
                            : isDark
                              ? 'bg-slate-800/70 hover:bg-slate-800'
                              : 'bg-white hover:bg-slate-50 ring-1 ring-inset ring-slate-200'
                      }`}
                    >
                      {/* The picture is the fastest way to recognize a night.
                          A 404 hides the tile rather than the whole entry. */}
                      <span className={`shrink-0 overflow-hidden ${
                        compact ? 'h-5 w-5' : 'h-6 w-6 rounded-lg'
                      } ${
                        isDark ? 'bg-slate-900' : 'bg-slate-100'
                      }`}>
                        {obs.thumbnailUrl && (
                          <img
                            src={obs.thumbnailUrl}
                            alt=""
                            loading="lazy"
                            className="h-full w-full object-cover"
                            onError={e => {
                              if (e.target instanceof HTMLImageElement) e.target.style.display = 'none';
                            }}
                          />
                        )}
                      </span>

                      <span className="min-w-0 flex-1">
                        <span className={`flex items-center gap-1`}>
                          {showTelescopeDots && scope && (
                            <span
                              className="h-1.5 w-1.5 shrink-0 rounded-full"
                              style={{ backgroundColor: nightSafeColor(scope.color, isNight) }}
                              aria-hidden="true"
                            />
                          )}
                          <span className={`block truncate text-[0.6875rem] font-medium ${
                            isDark ? 'text-slate-100' : 'text-slate-800'
                          }`}>
                            {name}
                          </span>
                          {mosaic && <Layers className="h-3 w-3 shrink-0 text-slate-400" aria-label={tl('objectMedia.tile.mosaic')} />}
                          {obs.hasNotes && (
                            <NotebookPen
                              className="h-2.5 w-2.5 shrink-0 text-slate-400"
                              aria-label={t('monthGrid.hasSessionNotes')}
                            />
                          )}
                        </span>
                        {!compact && (obs.startTime || dayPlan?.byObject.has(obs.objectId)) && (
                          <span className={`flex items-center gap-1 text-[0.625rem] tabular-nums ${
                            isDark ? 'text-slate-300' : 'text-slate-400'
                          }`}>
                            {obs.startTime && (
                              <>
                                <Clock className="h-2.5 w-2.5" />
                                {formatTime(obs.startTime)}
                              </>
                            )}
                            {dayPlan?.byObject.get(obs.objectId) && (
                              <PlanResultInline plan={dayPlan.byObject.get(obs.objectId)!} isDark={isDark} iconOnly="narrow" />
                            )}
                          </span>
                        )}
                      </span>
                      {compact && dayPlan?.byObject.get(obs.objectId) && (
                        <PlanResultInline plan={dayPlan.byObject.get(obs.objectId)!} isDark={isDark} iconOnly />
                      )}
                    </Link>
                  );
                })}

                {shown.plans.map(plan => (
                  <PlannedNightEntry key={plan.objectId} plan={plan} isDark={isDark} size={compact ? 'line' : 'cell'} />
                ))}

                {hiddenCount > 0 && (
                  <button
                    onClick={e => {
                      e.stopPropagation();
                      onExpandDay(day.date, e.currentTarget.getBoundingClientRect());
                    }}
                    className={`block w-full rounded-lg px-2 py-0.5 text-left text-[0.625rem] font-medium transition ${
                      isDark ? 'text-slate-500 hover:bg-accent-500/10 hover:text-accent-400' : 'text-slate-400 hover:bg-accent-50 hover:text-accent-600'
                    }`}
                  >
                    {t('monthGrid.moreCount', { count: hiddenCount })}
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      </>
      )}

      {/* An empty month is a dead end unless it says where the nights are. */}
      {!monthHasObservations && nearestDate && (
        <div className={`flex flex-wrap items-center gap-x-2 gap-y-1 border-t px-4 py-3 text-[0.8125rem] ${
          isDark ? 'border-slate-800 text-slate-500' : 'border-slate-200 text-slate-400'
        }`}>
          <CalendarOff className="h-3.5 w-3.5 shrink-0" />
          <span>{t('monthGrid.nothingRecordedIn', { month: monthLabel })}</span>
          <button
            onClick={onGoToNearest}
            className={`font-medium transition hover:underline ${accentText}`}
          >
            {t('monthGrid.jumpToClosest')}
          </button>
        </div>
      )}
    </div>
  );
}
