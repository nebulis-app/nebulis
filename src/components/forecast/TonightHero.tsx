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
  formatTime,
  scoreHex,
  scoreInkHex,
  scoreLabel,
  type DarkWindow, verdictText, } from '../../lib/forecastScore';
import { scoreNight } from '../../lib/plannerNight';
import { Tip } from '../ui/Tip';
import { dateFromKey } from '../../lib/nightWindow';
import { localDateKey, nextDateKey, resolveImagingWindow } from '../../lib/forecastNights';
import type { ImagingWindowInfo } from '../../lib/api/planner';
import type { ForecastData } from '../../lib/api/planner';
import { formatDate, formatNumber } from '../../lib/formatLocale';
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
  imagingWindow?: ImagingWindowInfo | null;
  night?: ForecastData['tonight']['night'];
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
  /** False for a night picked on the Planner, which must not be called Tonight. */
  isTonight?: boolean;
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
  hours, tonight, timeZone, darkWindow, tempUnit, selectedTime, onSelect, lightPollution, isTonight = true,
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
  const inProgress = !!tonight.sunset && !!tonight.sunrise
    && nowMs >= Date.parse(tonight.sunset) && nowMs < Date.parse(tonight.sunrise);

  // The headline rating is the same roll-up the Planner strip and the outlook
  // cards use (scoreNight), so tonight cannot read differently on another page.
  const night = scoreNight(hours, tonight.moonIllumination, timeZone, darkWindow, t, nowMs);
  const nightScore = night?.score ?? 0;

  const best = night?.bestWindow ?? null;
  const bestHour = night?.bestHour ?? null;
  const leastBad = night?.leastBadHour ?? null;
  const passed = night?.passedWindow ?? null;
  const hex = scoreHex(nightScore, isNight);
  // The panel is pale in the light theme, so the headline word takes the darker ink of its band.
  const headlineHex = !isDark && !isNight ? scoreInkHex(nightScore) : hex;

  // The decision first: when it is clear. The score and what to point at come under it.
  const reason = tonight.night?.reason;
  const bright = tonight.night?.level === 'bright';
  const headline = night?.verdict ? verdictText(night.verdict, timeZone, t, reason, bright) : scoreLabel(nightScore, t);
  const darkest = tonight.night?.darkestAt ? formatTime(tonight.night.darkestAt, timeZone) : null;
  const sunDown = bright && tonight.night?.sunDepth !== undefined
    ? t('common:nightLevel.sunDown', { degrees: formatNumber(tonight.night.sunDepth, { maximumFractionDigits: 1 }) })
    : null;

  // The site's own window, the hours the score reads: not the raw twilight.
  const win = resolveImagingWindow(tonight);
  const darkLabel = win
    ? {
      value: `${formatNumber((win.endMs - win.startMs) / 3_600_000, { maximumFractionDigits: 1 })}h`,
      sub: bright
        ? [t('common:nightLevel.bright'), sunDown].filter(Boolean).join(', ')
        : win.astronomical ? t('tonightHero.astronomicalDark') : t('tonightHero.nauticalDark'),
    }
    : { value: '—', sub: t('tonightHero.noDarkWindow') };
  const windowOpens = win ? fmt(win.startIso) : null;
  const windowCloses = win ? fmt(win.endIso) : null;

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
            {/* With no verdict the headline is the band name, so the dial does not say it again. */}
            <ScoreDial score={nightScore} size={104} showLabel={false} caption={night?.verdict ? scoreLabel(nightScore, t) : undefined} />
            <div className="min-w-0">
              <div className="text-[0.6875rem] font-medium text-slate-500">
                {[isTonight && t('tonightHero.tonight'), eveningKey && `${dayOf(eveningKey)} → ${dayOf(morningKey)}`].filter(Boolean).join(' · ')}
                {inProgress && <span className="ml-2 normal-case tracking-normal text-slate-500">{t('tonightHero.inProgress')}</span>}
              </div>
              <h2
                className="mt-1 font-display text-2xl font-bold leading-tight tracking-tight sm:text-3xl"
                style={{ color: headlineHex, textShadow: isDark || isNight ? `0 0 28px ${hex}4d` : 'none' }}
              >
                {headline}
              </h2>
              {night?.agreement && (
                <Tip text={t(`common:cloudAgreement.${night.agreement}Tip`)} focusable>
                  <span className="mt-2 inline-block cursor-help text-sm text-white/70 underline decoration-white/30 decoration-dotted underline-offset-4">
                    {t(`common:cloudAgreement.${night.agreement}`)}
                  </span>
                </Tip>
              )}
              {night && (bright || night.moonInDark) && night.narrowbandScore > nightScore && (
                <p className="mt-2 text-sm font-medium tabular-nums text-white/70">
                  {t('tonightHero.narrowband', { score: night.narrowbandScore })}
                </p>
              )}
              {reason === 'settings' && <p className="mt-2 text-sm text-white/70">{t('tonightHero.changeSettings')}</p>}
              {bright && darkest
                ? <p className="mt-2 max-w-md text-sm leading-relaxed text-white/70">{t('common:nightLevel.brightLine', { time: darkest })}</p>
                : night?.tip && <p className="mt-2 max-w-md text-sm leading-relaxed text-white/70">{night.tip}</p>}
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
            sub={windowOpens ? t('tonightHero.darkBy', { time: windowOpens }) : t('tonightHero.noDarkWindow')}
          />
          <StatCell
            icon={<Sunrise className="h-3.5 w-3.5" />}
            label={`${t('tonightHero.sunrise')}${morningKey ? ` · ${dayOf(morningKey, true)}` : ''}`}
            value={formatTime(tonight.sunrise, timeZone)}
            sub={windowCloses ? t('tonightHero.dawnFrom', { time: windowCloses }) : t('tonightHero.noDarkWindow')}
          />
          <StatCell
            icon={<Star className="h-3.5 w-3.5" />}
            label={t(passed && (best || bestHour) ? 'tonightHero.nextWindow' : bestHour ? 'tonightHero.bestHour' : 'tonightHero.bestWindow')}
            value={best
              ? t('tonightHero.windowRange', { start: fmt(best.start.toISOString()), end: fmt(best.end.toISOString()) })
              : bestHour
                ? t('tonightHero.windowRange', { start: fmt(bestHour.start.toISOString()), end: fmt(bestHour.end.toISOString()) })
                : t(passed ? 'tonightHero.passed' : leastBad ? 'tonightHero.leastBad' : 'tonightHero.noneTonight')}
            sub={passed
              ? t(best ? 'tonightHero.bestPassed' : 'tonightHero.passedWas', { start: fmt(passed.start.toISOString()), end: fmt(passed.end.toISOString()) })
              : best
                ? t('tonightHero.windowAverage', { hours: best.hours, avg: best.avg })
                : bestHour
                  ? t('tonightHero.bestHourSub', { score: bestHour.score })
                  : leastBad
                    ? t('tonightHero.leastBadSub', { time: fmt(leastBad.start.toISOString()), score: leastBad.score })
                    : t('tonightHero.noClearHour')}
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
