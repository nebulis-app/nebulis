/**
 * Is this night worth setting up for, and what is the Moon doing?
 *
 * One slim bar: the night's verdict with the Moon and cloud beside it, the
 * night picker on a wide screen, the site picker and the one action that
 * belongs to the night itself. There is no banner and no big form of it; the
 * dark window, the Moon's hours and the hourly weather are drawn on the
 * timeline itself rather than described in text above it.
 *
 * A plain row on the page, no card. It is written with the dark theme's light-on-dark
 * colors, which the light theme mirrors (`hero-soft`).
 */
import type { ReactNode } from 'react';
import { Tip } from '../ui/Tip';
import { CloudSun, Droplets, Sparkles } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { NoWindowReason } from '../../lib/imagingWindow';
import type { NightLevel } from '../../lib/api/planner';
import { useReturnsText } from '../../hooks/useReturnsText';
import { formatTime, scoreHex, scoreInkHex, scoreLabel, verdictText } from '../../lib/forecastScore';
import type { NightConditions } from '../../lib/plannerNight';
import { MoonDisk } from '../ui/MoonDisk';
import { ScoreDial } from '../ui/ScoreDial';
import { translateMoonPhase } from '../../lib/moonPhaseLabel';
import type { NightFilterAdvice } from '../../lib/nightFilterAdvice';
import { formatDate } from '../../lib/formatLocale';
import { useTheme } from '../../hooks/useTheme';

interface Props {
  /** The night's date, given only when the night picker cannot say it alone: a
   *  night in another month, whose chip shows just the day. */
  date?: Date;
  /** Null past the forecast horizon, or when no weather could be fetched. */
  conditions: NightConditions | null;
  /** Why the night has no imaging window, when it has none. */
  noWindowReason?: NoWindowReason | null;
  /** How dark the night gets, and when it is next dark. */
  level?: NightLevel | null;
  nextDarkDate?: string | null;
  moonIllumination: number;
  moonPhase: string;
  moonRise: Date | null;
  moonSet: Date | null;
  /** Broadband or narrowband, from the Moon over the dark window. Null when
   *  there is no location to work it out from. */
  filterAdvice?: NightFilterAdvice | null;
  timeZone?: string;
  canAutoPlan: boolean;
  onAutoPlan: () => void;
  /** Opens the full forecast for this night. Omitted when there is no weather
   *  to show, in which case the rating block is not interactive. */
  onOpenWeather?: () => void;
  /** Slot for the save indicator and anything else status-shaped. */
  status?: ReactNode;
  /** The night picker in its slim form, shown before the verdict from 1440px
   *  up. The page keeps its own row everywhere else. */
  nightPicker?: ReactNode;
}

export function NightHero({
  date,
  conditions, noWindowReason,
  moonIllumination,
  moonPhase,
  moonRise,
  moonSet,
  filterAdvice,
  timeZone,
  canAutoPlan,
  onAutoPlan,
  onOpenWeather,
  status,
  nightPicker,
  level,
  nextDarkDate,
}: Props) {
  const { t } = useTranslation('planner');
  const { isNight, isDark } = useTheme();
  const hex = conditions ? scoreHex(conditions.score, isNight) : (isNight ? '#661a1a' : '#64748b');
  // On a pale light panel the band's dark-panel colors are too bright to read as text.
  const verdictHex = conditions ? (isDark || isNight ? hex : scoreInkHex(conditions.score, isNight)) : hex;
  const fmt = (d: Date | null) => (d ? formatTime(d.toISOString(), timeZone) : null);
  const returns = useReturnsText(level === 'too_bright' || level === 'sun_up' ? nextDarkDate : null);

  const moonTimes = [
    fmt(moonRise) && t('nightHero.rises', { time: fmt(moonRise) }),
    fmt(moonSet) && t('nightHero.sets', { time: fmt(moonSet) }),
  ].filter(Boolean).join(' · ');

  // The night's verdict with the Moon and cloud beside it.
  const verdictBlock = (
      <div
        role={onOpenWeather ? 'button' : undefined}
        tabIndex={onOpenWeather ? 0 : undefined}
        onClick={onOpenWeather}
        onKeyDown={onOpenWeather
          ? (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); onOpenWeather(); } }
          : undefined}
        title={onOpenWeather ? t('nightHero.openForecastTitle') : undefined}
        aria-label={onOpenWeather ? t('nightHero.openForecastTitle') : undefined}
        className={`flex min-w-0 items-center gap-2.5 rounded-lg ${
          onOpenWeather ? 'cursor-pointer outline-none transition hover:bg-white/[0.04] focus-visible:ring-2 focus-visible:ring-white/30' : ''
        }`}
      >
        {conditions ? (
          <ScoreDial score={conditions.score} size={36} showLabel={false} />
        ) : (
          <CloudSun className="h-5 w-5 text-slate-400" />
        )}
        <div className="min-w-0 leading-tight">
          <div className="flex flex-wrap items-baseline gap-x-2">
            <span
              className="text-sm font-bold"
              style={conditions ? { color: verdictHex } : { color: isNight ? '#cc3434' : 'var(--color-slate-300)' }}
            >
              {conditions ? (conditions.verdict ? verdictText(conditions.verdict, timeZone, t, noWindowReason, level === 'bright') : scoreLabel(conditions.score, t))
                : level === 'sun_up' ? t('common:nightVerdict.sunUp')
                  : level === 'too_bright' ? t('common:nightVerdict.noDarkness') : t('nightHero.noForecastYet')}
            </span>
            <span className="flex items-center gap-1.5 text-[0.6875rem] text-slate-300">
              {date && <span>{formatDate(date, { month: 'short', day: 'numeric' })}</span>}
              {status}
            </span>
          </div>
          {/* The Moon and the sky's cloud ride along with the verdict: they are
              the two facts that decide how good the night is. */}
          <div className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[0.6875rem] text-slate-300">
            {/* The picture shows the phase, so the name and the rise and set times are left to the tooltip. */}
            <Tip text={[translateMoonPhase(t, moonPhase), moonTimes].filter(Boolean).join(' · ')} describe={false} className="inline-flex">
              <span className="inline-flex items-center gap-1.5">
                <MoonDisk illumination={moonIllumination} phase={moonPhase} size={18} />
                {t('nightHero.litPercent', { percent: Math.round(moonIllumination) })}
              </span>
            </Tip>
            {conditions && (
              <span>{t('nightHero.cloudPercent', { percent: Math.round(conditions.cloudCover) })}</span>
            )}
            {filterAdvice && (
              <Tip text={t('nightHero.filterAdviceTitle')} describe={false} className="inline-flex">
                <span>
                  {filterAdvice.kind === 'broadbandUntil' || filterAdvice.kind === 'broadbandFrom'
                    ? t(`nightHero.filterAdvice.${filterAdvice.kind}`, { time: fmt(filterAdvice.at) })
                    : t(`nightHero.filterAdvice.${filterAdvice.kind}`)}
                </span>
              </Tip>
            )}
            {level === 'bright' && <span>{t('nightHero.bright')}</span>}
            {returns && <span>{returns}</span>}
            {conditions?.dewRisk && (
              <span className="inline-flex items-center gap-1 text-amber-300">
                <Droplets className="h-3 w-3" />
                {t('nightHero.dewRisk')}
              </span>
            )}
          </div>
        </div>
      </div>
  );

  return (
    <section className="hero-soft hero-flat">
      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        {/* The nav already says Planner; keep the heading for screen readers only. */}
        <h1 className="sr-only">{t('nightHero.title')}</h1>
        {nightPicker && <div className="hidden shrink-0 min-[1440px]:block">{nightPicker}</div>}
        <div className="min-w-0 min-[1440px]:flex-1">{verdictBlock}</div>
        <div className="ml-auto flex items-center gap-2">
          {canAutoPlan && (
            <button
              onClick={onAutoPlan}
              className="inline-flex shrink-0 items-center justify-center gap-2 rounded-xl bg-action px-3.5 py-2 text-sm font-semibold text-action-ink transition hover:bg-action-hover"
            >
              <Sparkles className="h-4 w-4" />
              {t('nightHero.planMyNight')}
            </button>
          )}
        </div>
      </div>
    </section>
  );
}
