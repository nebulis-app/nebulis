/**
 * Control bar for the observations page.
 *
 * The top row of the calendar / list / map card: the view switch on the left,
 * the month stepper centered (calendar view only), and the telescope filter
 * plus Share on the right. The page wraps this and the view below it in one
 * bordered card, so this renders as a header strip with just a bottom divider,
 * not a card of its own. It used to be a loose row of pills floating between
 * the hero and the grid, crammed against the hero's bottom edge.
 *
 * The month navigation used to live in the grid's own header; it moved here so
 * there is a single control row for whichever view is open.
 *
 * Below `xl` the filter, planned and share are icons, and on a phone the month gets a second row. The name of a
 * telescope you filter by gets a chip under them, because the icon alone cannot say which one it is.
 */
import { useTranslation } from 'react-i18next';
import { Tip } from '../ui/Tip';
import {
  Calendar, ChevronDown, ChevronLeft, ChevronRight,
  CalendarClock, List, Map as MapIcon, Share2, Telescope, X,
} from 'lucide-react';
import type { TelescopeProfile } from '../../lib/api/telescopes';
import { MonthYearMenu } from './MonthYearMenu';
import { formatFocal } from '../../lib/rigLabel';
import { FILTER_ON, segment } from '../filters/selection';

export type ObservationsView = 'calendar' | 'list' | 'map';

export const ALL_TELESCOPES_FILTER = '__all__';

interface Props {
  view: ObservationsView;
  onViewChange: (v: ObservationsView) => void;
  /** Empty when there is only one rig (one telescope with at most one
   *  optical train), which hides the filter. */
  telescopes: TelescopeProfile[];
  telescopeFilter: string;
  onTelescopeFilterChange: (id: string) => void;
  /** Calendar-view toggle for Planner nights; null hides it (no plans this month). */
  showPlanned: { value: boolean; onChange: (v: boolean) => void } | null;
  onShare: (() => void) | null;
  shareTitle: string;
  isDark: boolean;
  /** Month navigation, shown in calendar view only. The list and map are not
   *  month-scoped, so the stepper is hidden there. */
  monthLabel: string;
  /** The year and month (0-11) currently on the calendar, for the picker. */
  year: number;
  month: number;
  onPickMonthYear: (year: number, month: number) => void;
  /** True when the grid is already on the month `today` falls in. */
  isCurrentMonth: boolean;
  onNavigateMonth: (direction: -1 | 1) => void;
  onGoToToday: () => void;
}

const VIEWS: { id: ObservationsView; labelKey: string; Icon: typeof Calendar }[] = [
  { id: 'calendar', labelKey: 'toolbar.viewCalendar', Icon: Calendar },
  { id: 'list', labelKey: 'toolbar.viewList', Icon: List },
  { id: 'map', labelKey: 'toolbar.viewMap', Icon: MapIcon },
];

export function ObservationsToolbar({
  view, onViewChange,
  telescopes, telescopeFilter, onTelescopeFilterChange,
  showPlanned, onShare, shareTitle, isDark,
  monthLabel, year, month, onPickMonthYear,
  isCurrentMonth, onNavigateMonth, onGoToToday,
}: Props) {
  const { t } = useTranslation('observations');
  const controlBase = isDark
    ? 'bg-slate-900/70 ring-slate-700/60 text-slate-200'
    : 'bg-white ring-slate-200 text-slate-800';

  const stepBtn = isDark
    ? 'text-slate-400 hover:bg-slate-800'
    : 'text-slate-500 hover:bg-slate-100';

  const todayBtn = isDark
    ? 'text-slate-400 hover:bg-slate-800 hover:text-slate-100'
    : 'text-slate-500 hover:bg-slate-100 hover:text-slate-800';

  // Icon-only and square below `xl`, where the words would wrap the row.
  const iconOnly = 'max-xl:h-9 max-xl:w-9 max-xl:justify-center max-xl:px-0';
  const filtered = telescopeFilter !== ALL_TELESCOPES_FILTER;
  const [filterScopeId, filterConfigId] = telescopeFilter.split('|');
  const filterScope = filtered ? telescopes.find(s => s.id === filterScopeId) : undefined;
  const filterName = [filterScope?.name, filterScope?.opticalConfigs?.find(c => c.id === filterConfigId)?.name].filter(Boolean).join(' · ');

  return (
    <div
      className={`border-b px-3 py-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}
    >
      <div className="flex flex-wrap items-center justify-between gap-2 sm:grid sm:grid-cols-[1fr_auto_1fr] sm:items-center">
        {/* View switch */}
        <div
          role="group"
          aria-label={t('toolbar.viewGroup')}
          className={`inline-flex items-center gap-0.5 rounded-xl p-0.5 ring-1 ring-inset sm:justify-self-start ${
            isDark ? 'bg-slate-900/70 ring-slate-700/60' : 'bg-white ring-slate-200'
          }`}
        >
          {VIEWS.map(({ id, labelKey, Icon }) => {
            const active = view === id;
            // The active pill is filled in light mode and tinted in dark, rather
            // than tinted in both. A tint reads well on a dark surface, but
            return (
              <button
                key={id}
                onClick={() => onViewChange(id)}
                aria-pressed={active}
                className={`${segment(isDark, active)} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40`}
              >
                <Icon className="h-3.5 w-3.5 max-sm:hidden" />
                {t(labelKey)}
              </button>
            );
          })}
        </div>

        {/* Month stepper — centered, calendar view only. The list and map show
            the whole record, so there is no month to step through. */}
        {view === 'calendar' ? (
          <div className="order-3 flex w-full items-center gap-1 sm:order-none sm:w-auto sm:justify-self-center">
            <button
              onClick={() => onNavigateMonth(-1)}
              aria-label={t('toolbar.previousMonth')}
              className={`rounded-lg p-1.5 transition ${stepBtn}`}
            >
              <ChevronLeft className="h-4 w-4" />
            </button>
            <MonthYearMenu
              year={year}
              month={month}
              label={monthLabel}
              isDark={isDark}
              onPick={onPickMonthYear}
            />
            <button
              onClick={() => onNavigateMonth(1)}
              aria-label={t('toolbar.nextMonth')}
              className={`rounded-lg p-1.5 transition ${stepBtn}`}
            >
              <ChevronRight className="h-4 w-4" />
            </button>
            {!isCurrentMonth && (
              <button
                onClick={onGoToToday}
                className={`ml-auto rounded-xl px-2 py-2 text-xs sm:ml-1 sm:px-3 font-medium transition ${todayBtn}`}
              >
                {t('toolbar.today')}
              </button>
            )}
          </div>
        ) : (
          <div className="hidden sm:block" />
        )}

        {/* Telescope filter + Share */}
        <div className="flex items-center gap-1 sm:flex-wrap sm:gap-2 sm:justify-self-end">
          {telescopes.length > 0 && (
            /**
             * `appearance-none` is load-bearing. A native select honors
             * `padding-left` in Chromium but clamps it in Safari, so the leading
             * icon ended up sitting on top of the first word of the label there
             * however much padding was set. Stripping the native appearance makes
             * the box ours in every browser, which then means drawing the chevron
             * ourselves since that goes with it.
             * `field-sizing-content` fits the box to the choice shown. Left alone, a select is as wide as its longest option.
             */
            <div className={`relative inline-flex items-center ${iconOnly} max-xl:rounded-xl max-xl:ring-1 max-xl:ring-inset max-xl:focus-within:ring-2 max-xl:focus-within:ring-accent-500/40 ${
              filtered ? `max-xl:bg-accent-500/15 max-xl:ring-accent-500/30 ${isDark ? 'text-accent-400' : 'text-accent-700'}` : isDark ? 'max-xl:bg-slate-900/70 max-xl:ring-slate-700/60' : 'max-xl:bg-white max-xl:ring-slate-200'
            }`}>
              <Telescope
                className={`pointer-events-none h-3.5 w-3.5 xl:absolute xl:left-3 ${
                  filtered ? (isDark ? 'xl:text-slate-500' : 'xl:text-slate-400') : isDark ? 'text-slate-400 xl:text-slate-500' : 'text-slate-500 xl:text-slate-400'
                }`}
              />
              <select
                value={telescopeFilter}
                onChange={e => onTelescopeFilterChange(e.target.value)}
                aria-label={t('toolbar.filterByTelescope')}
                className={`cursor-pointer appearance-none rounded-xl xl:field-sizing-content xl:max-w-56 truncate max-xl:absolute max-xl:inset-0 max-xl:h-full max-xl:w-full max-xl:opacity-0 py-2 max-xl:px-0 xl:pl-9 xl:pr-8 text-xs ring-1 ring-inset transition
                  focus:outline-none focus:ring-2 focus:ring-accent-500/40 ${controlBase}`}
              >
                <option value={ALL_TELESCOPES_FILTER}>{t('toolbar.allTelescopes')}</option>
                {telescopes.map(scope => {
                  const configs = scope.opticalConfigs ?? [];
                  // A telescope with several optical trains also offers each
                  // train on its own (value `telescopeId|configId`).
                  return configs.length >= 2 ? (
                    <optgroup key={scope.id} label={scope.name}>
                      <option value={scope.id}>{t('toolbar.allTrains', { name: scope.name })}</option>
                      {configs.map(c => (
                        <option key={c.id} value={`${scope.id}|${c.id}`}>
                          {`${scope.name} · ${c.name} · ${formatFocal(c.focalLengthMm)}`}
                        </option>
                      ))}
                    </optgroup>
                  ) : (
                    <option key={scope.id} value={scope.id}>{scope.name}</option>
                  );
                })}
              </select>
              <ChevronDown
                className={`pointer-events-none absolute right-3 h-3.5 w-3.5 max-xl:hidden ${
                  isDark ? 'text-slate-500' : 'text-slate-400'
                }`}
              />
            </div>
          )}

          {showPlanned && (
            <Tip text={t('toolbar.showPlannedTitle')} describe={false} className="inline-flex">
              <button
                type="button"
                role="switch"
                aria-checked={showPlanned.value}
                onClick={() => showPlanned.onChange(!showPlanned.value)}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium ring-1 ring-inset transition-colors ${iconOnly}
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 ${
                  showPlanned.value
                    ? FILTER_ON
                    : isDark
                      ? 'bg-slate-900/70 text-slate-400 ring-slate-700/60 hover:bg-slate-800'
                      : 'bg-white text-slate-500 ring-slate-200 hover:bg-slate-100'
                }`}
              >
                <CalendarClock className="h-3.5 w-3.5" />
                <span className="max-xl:sr-only">{t('toolbar.showPlanned')}</span>
              </button>
            </Tip>
          )}

          {onShare && (
            <Tip text={shareTitle} describe={false} className="inline-flex">
              <button
                onClick={onShare}
                className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-xs font-medium ring-1 ring-inset transition-colors ${iconOnly}
                  focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/40 ${
                  isDark
                    ? 'bg-slate-900/70 text-slate-200 ring-slate-700/60 hover:bg-slate-800'
                    : 'bg-white text-slate-700 ring-slate-200 hover:bg-slate-100'
                }`}
              >
                <Share2 className="h-3.5 w-3.5" />
                <span className="max-xl:sr-only">{t('toolbar.share')}</span>
              </button>
            </Tip>
          )}
        </div>

        {filterName && (
          <button
            type="button"
            onClick={() => onTelescopeFilterChange(ALL_TELESCOPES_FILTER)}
            className={`order-4 inline-flex max-w-full items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium justify-self-start md:hidden ${FILTER_ON}`}
          >
            <span className="truncate">{filterName}</span>
            <X className="h-3 w-3 shrink-0" aria-hidden="true" />
            <span className="sr-only">{t('toolbar.allTelescopes')}</span>
          </button>
        )}
      </div>
    </div>
  );
}
