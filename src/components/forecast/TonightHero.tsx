/**
 * The whole of tonight in one panel: how good it will be, what the Moon is
 * doing, when the dark actually starts and ends, and the hour-by-hour shape of
 * the night on a single time axis.
 *
 * The page title, the dark countdown and the site picker are the page header
 * (ForecastHeader), not part of this panel, which the Planner's weather popup
 * reuses on its own.
 *
 * The panel is dark in every theme. It is a picture of the night sky, and the
 * Catalogs hub sets the same precedent for imagery-backed panels, so the
 * surrounding page stays theme-driven while this stays night-side.
 */
import { useEffect, useState, type ReactNode } from 'react';
import { Star, Sunrise, Sunset, Timer } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ForecastHour } from '../../lib/api/planner';
import { translateMoonPhase } from '../../lib/moonPhaseLabel';
import {
  calculateVisibilityScore,
  formatTime,
  scoreHex,
  scoreInkHex,
  scoreLabel,
  type DarkWindow,
  type VisibilityResult,
} from '../../lib/forecastScore';
import { scoreNight } from '../../lib/plannerNight';
import { dateFromKey } from '../../lib/nightWindow';
import { localDateKey, nextDateKey } from '../../lib/forecastNights';
import { formatDate } from '../../lib/formatLocale';
import { MoonDisk } from '../ui/MoonDisk';
import { NightRibbon } from './NightRibbon';
import { ScoreDial } from '../ui/ScoreDial';
import { useTheme } from '../../hooks/useTheme';

interface TonightInfo {
  moonIllumination: number;
  moonPhase: string;
  moonRise: string | null;
  moonSet: string | null;
  sunset: string;
  sunrise: string;
  astronomicalTwilightEnd: string;
  astronomicalTwilightStart: string;
  nauticalTwilightEnd: string;
  nauticalTwilightStart: string;
  darkHours: number;
  nauticalDarkHours: number;
}

interface Props {
  hours: ForecastHour[];
  tonight: TonightInfo;
  timeZone?: string;
  darkWindow: DarkWindow | null;
  tempUnit: 'celsius' | 'fahrenheit';
  selectedTime: string | null;
  onSelect: (hour: ForecastHour) => void;
  /** The light-pollution cell. Built by the page, which owns the active site
   *  and the detect action, and rendered as a fifth cell in the key-times row. */
  lightPollution?: ReactNode;
}

/** Minimum per-hour score for an hour to count as worth being outside for. */
const USABLE_SCORE = 55;

interface BestWindow {
  start: string;
  end: string;
  hours: number;
  avg: number;
}

/**
 * Longest unbroken run of usable hours. A run beats a single brilliant hour
 * because setting up for one hour is rarely worth it, and this is the number
 * that decides whether tonight is a session or a write-off.
 */
function findBestWindow(scored: { hour: ForecastHour; vis: VisibilityResult }[]): BestWindow | null {
  let best: { from: number; to: number } | null = null;
  let runStart: number | null = null;

  for (let i = 0; i <= scored.length; i++) {
    const usable = i < scored.length && scored[i].vis.score >= USABLE_SCORE;
    if (usable && runStart == null) runStart = i;
    if (!usable && runStart != null) {
      const run = { from: runStart, to: i - 1 };
      if (!best || run.to - run.from > best.to - best.from) best = run;
      runStart = null;
    }
  }
  if (!best || best.to === best.from) return null;

  const slice = scored.slice(best.from, best.to + 1);
  return {
    start: slice[0].hour.time,
    end: slice[slice.length - 1].hour.time,
    hours: slice.length - 1,
    avg: Math.round(slice.reduce((a, s) => a + s.vis.score, 0) / slice.length),
  };
}

/** A key-facts cell in the hero. Exported so the light-pollution cell, which
 *  owns its own data, can sit in the same row rather than inventing a second
 *  look for the same thing. */
export function StatCell({ icon, label, value, sub, action, valueClass }: {
  icon: React.ReactNode;
  label: string;
  value: string;
  sub?: string;
  /** Rendered at the right end of the label row, e.g. a re-detect button. */
  action?: React.ReactNode;
  /** Overrides the value's color, e.g. the Bortle class's own tone. */
  valueClass?: string;
}) {
  return (
    <div className="min-w-0 border-t border-white/15 pt-3">
      <div className="flex items-center gap-1.5 text-[0.6875rem] font-medium text-slate-500">
        {icon}
        {label}
        {action && <span className="ml-auto">{action}</span>}
      </div>
      <div className={`mt-1.5 font-display text-lg font-semibold leading-none tabular-nums ${valueClass ?? 'text-white'}`}>
        {value}
      </div>
      {sub && <div className="mt-1.5 text-[0.6875rem] leading-tight text-slate-500">{sub}</div>}
    </div>
  );
}

/** The forecast panel for one night: the verdict, the Moon, the key times and the hour-by-hour ribbon. */
export function TonightHero(props: Props) {
  return <TonightPanel {...props} />;
}

function TonightPanel({
  hours, tonight, timeZone, darkWindow, tempUnit, selectedTime, onSelect, lightPollution,
}: Props) {
  const { t } = useTranslation('forecast');
  const { isNight, isDark } = useTheme();
  const fmt = (iso: string | null) => (iso ? formatTime(iso, timeZone) : null);

  // Which night this is. The forecast's "tonight" is the night that begins on the evening of the sunset shown and ends
  // the next morning, so before the 7 AM rollover it is the night that started yesterday evening. Say so in dates.
  const eveningKey = tonight.sunset ? localDateKey(new Date(tonight.sunset).getTime(), timeZone) : null;
  const morningKey = eveningKey ? nextDateKey(eveningKey) : null;
  const dayOf = (key: string | null, weekdayOnly = false) =>
    key ? formatDate(dateFromKey(key), weekdayOnly ? { weekday: 'short' } : { weekday: 'short', month: 'short', day: 'numeric' }) : '';
  // Kept in state (refreshed each minute) so rendering stays pure.
  const [nowMs, setNowMs] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNowMs(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);
  const inProgress = morningKey != null && !!tonight.sunrise
    && localDateKey(nowMs, timeZone) === morningKey && nowMs < new Date(tonight.sunrise).getTime();

  const scored = hours.map(h => ({
    hour: h,
    vis: calculateVisibilityScore(h, tonight.moonIllumination, timeZone, darkWindow, t, isNight),
  }));

  // The headline rating is the same roll-up the Planner strip and the outlook
  // cards use (scoreNight), so tonight cannot read differently on another page.
  const night = scoreNight(hours, tonight.moonIllumination, timeZone, darkWindow, t);
  const nightScore = night?.score ?? 0;

  const best = findBestWindow(scored);
  const hex = scoreHex(nightScore, isNight);
  // The panel is pale in the light theme, so the headline word takes the darker ink of its band.
  const headlineHex = !isDark && !isNight ? scoreInkHex(nightScore) : hex;

  // The recommendation for the middle of the usable window says more about the
  // night than the one for an arbitrary edge hour.
  const headlineAdvice = night?.advice ?? null;

  const darkLabel = tonight.darkHours > 0
    ? { value: `${tonight.darkHours}h`, sub: t('tonightHero.astronomicalDark') }
    : { value: `${tonight.nauticalDarkHours}h`, sub: t('tonightHero.nauticalDark') };

  const astroDusk = fmt(tonight.astronomicalTwilightEnd) ?? fmt(tonight.nauticalTwilightEnd);
  const astroDawn = fmt(tonight.astronomicalTwilightStart) ?? fmt(tonight.nauticalTwilightStart);

  return (
    <section className="relative overflow-hidden rounded-3xl bg-slate-950 hero-panel hero-soft">
      <div
        className="pointer-events-none absolute inset-0 opacity-70"
        style={{ background: `radial-gradient(90% 140% at 8% 0%, ${hex}1f 0%, transparent 60%)` }}
      />
      <div
        className="pointer-events-none absolute inset-0 rounded-3xl"
        style={{ boxShadow: 'inset 0 0 0 1px rgba(255,255,255,0.10)' }}
      />
      <div className="relative p-6 sm:p-8">
        {/* Rating + Moon */}
        <div className="flex flex-wrap items-start justify-between gap-8 sm:flex-nowrap sm:gap-6">
          <div className="flex items-center gap-5 sm:gap-6">
            <ScoreDial score={nightScore} size={132} showLabel={false} />
            <div className="min-w-0">
              <div className="text-[0.6875rem] font-medium text-slate-500">
                {eveningKey && morningKey
                  ? `${t('tonightHero.tonight')} · ${dayOf(eveningKey)} → ${dayOf(morningKey)}`
                  : t('tonightHero.tonight')}
                {inProgress && <span className="ml-2 normal-case tracking-normal text-slate-500">{t('tonightHero.inProgress')}</span>}
              </div>
              <h2
                className="font-display text-4xl font-bold leading-none tracking-tight sm:text-5xl"
                style={{ color: headlineHex, textShadow: isDark || isNight ? `0 0 28px ${hex}4d` : 'none' }}
              >
                {scoreLabel(nightScore, t)}
              </h2>
              {headlineAdvice && (
                <p className="mt-3 max-w-md text-sm leading-relaxed text-white/70">
                  {headlineAdvice}
                </p>
              )}
            </div>
          </div>

          {/* Fixed width so a longer phase name or rise/set string doesn't
              change how much space this block claims, which would otherwise
              shift the Moon disk left/right as the forecast changes night to
              night — see the same fix in the Planner's NightHero. */}
          <div className="flex w-full items-center gap-4 sm:w-72 sm:shrink-0">
            <MoonDisk
              illumination={tonight.moonIllumination}
              phase={tonight.moonPhase}
              size={88}
            />
            <div className="min-w-0 leading-tight">
              <div className="text-[0.6875rem] font-medium text-slate-500">
                {t('tonightHero.moon')}
              </div>
              <div className="mt-1 truncate font-display text-lg font-semibold text-white">
                {translateMoonPhase(t, tonight.moonPhase)}
              </div>
              <div className="mt-0.5 truncate text-sm text-slate-400 tabular-nums">
                {t('tonightHero.illuminated', { percent: Math.round(tonight.moonIllumination) })}
              </div>
              {/* Allowed to wrap rather than truncate: a half-printed
                  "Sets 4:0" reads as a real time. */}
              {(tonight.moonRise || tonight.moonSet) && (
                <div className="mt-1.5 text-[0.6875rem] text-slate-500 tabular-nums">
                  {fmt(tonight.moonRise) && t('tonightHero.rises', { time: fmt(tonight.moonRise) })}
                  {fmt(tonight.moonRise) && fmt(tonight.moonSet) && ' · '}
                  {fmt(tonight.moonSet) && t('tonightHero.sets', { time: fmt(tonight.moonSet) })}
                </div>
              )}
            </div>
          </div>
        </div>

        {/* Key times, plus light pollution once the page supplies that cell.
            Both column counts are spelled out rather than interpolated:
            Tailwind only emits a class it can see as a whole string. */}
        <div className={`mt-7 grid grid-cols-2 gap-3 ${lightPollution ? 'lg:grid-cols-5' : 'lg:grid-cols-4'}`}>
          <StatCell
            icon={<Timer className="h-3.5 w-3.5" />}
            label={t('tonightHero.darkHours')}
            value={darkLabel.value}
            sub={darkLabel.sub}
          />
          <StatCell
            icon={<Sunset className="h-3.5 w-3.5" />}
            label={`${t('tonightHero.sunset')}${eveningKey ? ` · ${dayOf(eveningKey, true)}` : ''}`}
            value={formatTime(tonight.sunset, timeZone)}
            sub={astroDusk ? t('tonightHero.darkBy', { time: astroDusk }) : t('tonightHero.noDarkWindow')}
          />
          <StatCell
            icon={<Sunrise className="h-3.5 w-3.5" />}
            label={`${t('tonightHero.sunrise')}${morningKey ? ` · ${dayOf(morningKey, true)}` : ''}`}
            value={formatTime(tonight.sunrise, timeZone)}
            sub={astroDawn ? t('tonightHero.dawnFrom', { time: astroDawn }) : t('tonightHero.noDarkWindow')}
          />
          <StatCell
            icon={<Star className="h-3.5 w-3.5" />}
            label={t('tonightHero.bestWindow')}
            value={best ? t('tonightHero.windowRange', { start: fmt(best.start), end: fmt(best.end) }) : t('tonightHero.noneTonight')}
            sub={best ? t('tonightHero.windowAverage', { hours: best.hours, avg: best.avg }) : t('tonightHero.nothingReaches', { score: USABLE_SCORE })}
          />
          {lightPollution}
        </div>

        {/* The night itself */}
        <div className="mt-7">
          <NightRibbon
            hours={hours}
            tonight={tonight}
            timeZone={timeZone}
            darkWindow={darkWindow}
            tempUnit={tempUnit}
            selectedTime={selectedTime}
            onSelect={onSelect}
          />
        </div>
      </div>
    </section>
  );
}
