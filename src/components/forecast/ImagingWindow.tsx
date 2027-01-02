/**
 * Tonight's imaging window.
 *
 * The dark window (astronomical twilight, falling back to nautical) with every
 * hour inside it tabulated, so you can tell whether the night is worth setting
 * up for and when the cloud, the dew or the Moon arrives.
 *
 * Every number comes from the same helpers the rest of the page uses:
 * `calculateVisibilityScore` and `scoreLabel` from forecastScore, and the
 * window bounds and the Moon's up-spans from forecastNights/forecastScore. The
 * table therefore cannot disagree with the ribbon or the hour detail about the
 * night it is describing.
 */
import { Camera, CloudSun, Droplets, Moon, Wind } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ForecastHour } from '../../lib/api/planner';
import {
  calculateVisibilityScore,
  formatTemp,
  formatTime,
  formatWind,
  moonUpSpans,
  scoreHex,
  scoreInkHex,
  scoreLabel,
  type DarkWindow,
} from '../../lib/forecastScore';
import { CLEAR_MAX_CLOUD } from '../../lib/nightVerdict';
import {
  hoursInWindow,
  resolveImagingWindow,
  type TwilightTimes,
} from '../../lib/forecastNights';
import { useTheme } from '../../hooks/useTheme';
import { Tip } from '../ui/Tip';
import { formatNumber } from '../../lib/formatLocale';

interface TonightInfo extends TwilightTimes {
  moonIllumination: number;
  moonRise: string | null;
  moonSet: string | null;
}

interface Props {
  hours: ForecastHour[];
  tonight: TonightInfo;
  timeZone?: string;
  darkWindow: DarkWindow | null;
  tempUnit: 'celsius' | 'fahrenheit';
  windUnit: 'mph' | 'kmh';
  isDark: boolean;
  /** Inside a Home widget: no card or title of its own, and the table scrolls to fill the widget. */
  embedded?: boolean;
  /** Inside a card that already has its border and title: neither is drawn again. */
  bare?: boolean;
}

/** One cell in the header label row. */
function ColLabel({ children, minW = '' }: { children: React.ReactNode; minW?: string }) {
  return (
    <th scope="col" className={`py-2 px-3 text-left text-[0.6875rem] font-medium uppercase tracking-[0.14em] whitespace-nowrap ${minW}`}>
      {children}
    </th>
  );
}

/** The hour's score: a colored dot, the number, and a bar scaled to 0-100 in the band's color that takes the column's spare
 *  width, so the page's extra room becomes a profile of the night when you read down it. The band's word shows only where
 *  the band changes, so a night of identical hours is not a column of identical labels; the legend explains the colors. */
function ScoreChip({ score, label, showLabel, isNight, isDark }: { score: number; label: string; showLabel: boolean; isNight: boolean; isDark: boolean }) {
  const hex = scoreHex(score, isNight);
  // The band color stays bright on the bar and dot; text on a pale panel takes the darker ink of its band.
  const textHex = isDark ? hex : scoreInkHex(score, isNight);
  return (
    <div className="flex items-center gap-3" title={label}>
      <span className="inline-flex w-[6.5rem] shrink-0 items-center gap-2 tabular-nums">
        <span className="h-2 w-2 shrink-0 rounded-full" style={{ backgroundColor: hex }} aria-hidden="true" />
        <span className={`text-xs font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{score}</span>
        <span className={showLabel ? 'text-[0.6875rem] font-medium' : 'sr-only'} style={showLabel ? { color: textHex } : undefined}>{label}</span>
      </span>
      <span className={`h-1.5 flex-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} aria-hidden="true">
        <span className="block h-full rounded-full" style={{ width: `${Math.max(0, Math.min(100, score))}%`, backgroundColor: hex }} />
      </span>
    </div>
  );
}

/** Cloud cover: the number first, then a short bar. A clear hour draws no bar at all, so a
 *  night of 0% reads as clear and not as a column of empty tracks. */
function CloudBar({ pct, range, isDark }: { pct: number; range?: string; isDark: boolean }) {
  const color = pct <= CLEAR_MAX_CLOUD ? 'bg-emerald-500' : pct <= 60 ? 'bg-amber-400' : 'bg-slate-400';
  return (
    <div className="flex items-center gap-3">
      <span className="w-9 shrink-0 text-right tabular-nums text-[0.6875rem]">{pct}%</span>
      {range && <span className={`shrink-0 tabular-nums text-[0.6875rem] ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{range}</span>}
      {pct > 0 && (
        <span className={`h-1.5 flex-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} aria-hidden="true">
          <span className={`block h-full rounded-full ${color}`} style={{ width: `${pct}%` }} />
        </span>
      )}
    </div>
  );
}

/** How the site's settings move the window, in words: "starts 30 min after dusk, ends 1 h before dawn". */
function offsetText(t: (k: string, o?: Record<string, unknown>) => string, startMin: number, endMin: number): string {
  const span = (m: number) => (Math.abs(m) % 60 === 0 ? t('imagingWindow.hours', { count: Math.abs(m) / 60 }) : t('imagingWindow.minutes', { count: Math.abs(m) }));
  const parts: string[] = [];
  if (startMin > 0) parts.push(t('imagingWindow.startsLater', { span: span(startMin) }));
  if (startMin < 0) parts.push(t('imagingWindow.startsEarlier', { span: span(startMin) }));
  if (endMin > 0) parts.push(t('imagingWindow.endsEarlier', { span: span(endMin) }));
  if (endMin < 0) parts.push(t('imagingWindow.endsLater', { span: span(endMin) }));
  return parts.join(', ');
}

export function ImagingWindow({
  hours, tonight, timeZone, darkWindow, tempUnit, windUnit, isDark, embedded = false, bare = false,
}: Props) {
  const { t } = useTranslation('forecast');
  const { isNight } = useTheme();

  const win = resolveImagingWindow(tonight);
  if (!win) return null;

  const windowHours = hoursInWindow(hours, win);
  // With fewer than two hours there is nothing to tabulate: a single row is not
  // a window, and it is what a night with no real darkness collapses to.
  if (windowHours.length < 2) return null;

  // The Moon is only claimed to be up where a rise or set time says so. With
  // neither, the illumination is still shown but no span is asserted, because
  // an empty span list cannot distinguish "down all night" from "unknown".
  const moonKnown = tonight.moonRise != null || tonight.moonSet != null;
  const moonSpans = moonUpSpans(win.startMs, win.endMs, tonight.moonRise, tonight.moonSet);
  // The table starts with the hour darkness falls in, which begins before the window does, so the rows are checked
  // against the spans of the whole table. Closed at both ends, or the first and last rows of a night the Moon is up for
  // in its entirety would read as moonless.
  const rowTimes = windowHours.map(h => new Date(h.time).getTime());
  const rowSpans = moonUpSpans(
    Math.min(win.startMs, rowTimes[0]), Math.max(win.endMs, rowTimes[rowTimes.length - 1]), tonight.moonRise, tonight.moonSet,
  );
  const moonUpAt = (ms: number) => rowSpans.some(([a, b]) => ms >= a && ms <= b);
  const moonUpSomeTime = moonSpans.length > 0;
  const moonIsBright = tonight.moonIllumination > 70;
  // A Moon that is down for the whole window says nothing in a column of identical "Down" cells; the note under the table
  // already says so once. The column returns when the Moon is up for any of the window.
  const showMoonCol = !(moonKnown && !moonUpSomeTime && !rowTimes.some(moonUpAt));
  // A single run reads as one range; the two-run case (up at dusk, sets, rises
  // again before dawn) must not be flattened into "up from X to Y", which is
  // the same over-claim in the summary that the column had per row.
  const moonSingleSpan = moonSpans.length === 1 ? moonSpans[0] : null;
  const moonSplit = moonSpans.length > 1
    ? { until: moonSpans[0][1], from: moonSpans[moonSpans.length - 1][0] }
    : null;

  // Every hour's score once, so a row can compare its band with the row above it.
  const scores = windowHours.map(h => calculateVisibilityScore(h, tonight.moonIllumination, timeZone, darkWindow, t, isNight));
  // The first hour the air closes in on its dew point: a risk (under 3 degrees C, where the app warns) or, failing that, one to watch.
  const firstRisk = windowHours.find(h => h.temperature - h.dewPoint < 3);
  const firstWatch = firstRisk ? undefined : windowHours.find(h => h.temperature - h.dewPoint < 5);
  const dewLine = firstRisk
    ? t('imagingWindow.dewFrom', { time: formatTime(firstRisk.time, timeZone) })
    : firstWatch
      ? t('imagingWindow.dewWatchFrom', { time: formatTime(firstWatch.time, timeZone) })
      : null;
  const fmtMs = (ms: number) => formatTime(new Date(ms).toISOString(), timeZone);
  const rowBase = isDark ? 'border-slate-800/60' : 'border-slate-100';
  const rowAlt = isDark ? 'bg-slate-800/30' : 'bg-slate-50/70';
  const cellText = isDark ? 'text-slate-300' : 'text-slate-600';
  const mutedText = isDark ? 'text-slate-400' : 'text-slate-500';
  const amberText = isDark ? 'text-amber-400' : 'text-accent-700';

  return (
    <section
      aria-label={t('imagingWindow.ariaLabel')}
      className={embedded ? 'flex h-full flex-col' : bare ? '' : `rounded-2xl border overflow-hidden ${
        isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200'
      }`}
    >
      <div className={`${embedded ? 'shrink-0 pb-2' : 'px-5 py-4'} border-b flex flex-wrap items-center justify-between gap-3 ${
        isDark ? 'border-slate-800' : 'border-slate-100'
      }`}>
        <div className="flex items-center gap-2.5">
          {!embedded && !bare && <Camera className={`h-4 w-4 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} />}
          <div>
            {!embedded && !bare && (
              <h2 className={`font-display font-semibold leading-tight ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>
                {t('imagingWindow.title')}
              </h2>
            )}
            <p className={`text-[0.6875rem] mt-0.5 ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {win.bright ? t('common:nightLevel.bright') : win.astronomical ? t('imagingWindow.astronomicalDark') : t('imagingWindow.nauticalDark')}
              {(win.startOffsetMin !== 0 || win.endOffsetMin !== 0) && ` · ${offsetText(t, win.startOffsetMin, win.endOffsetMin)}`}
            </p>
          </div>
        </div>

        {/* Window start to end, with how many hours it covers. */}
        <div className={`flex items-center gap-1.5 rounded-xl font-medium tabular-nums ${embedded ? 'px-2 py-1 text-xs' : 'px-3 py-2 text-sm'} ${
          embedded
            ? (isDark
              ? 'bg-accent-500/10 text-accent-300 ring-1 ring-inset ring-accent-500/20'
              : 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-500/30')
            : isDark
            ? 'bg-accent-500/10 text-accent-300 ring-1 ring-inset ring-accent-500/20'
            : 'bg-accent-50 text-accent-700 ring-1 ring-inset ring-accent-500/30'
        }`}>
          <span>{formatTime(win.startIso, timeZone)}</span>
          <span className="opacity-50">→</span>
          <span>{formatTime(win.endIso, timeZone)}</span>
          <span className={`ml-1 text-[0.6875rem] font-normal ${embedded ? (isDark ? 'text-accent-400' : 'text-accent-700') : isDark ? 'text-accent-400' : 'text-accent-600'}`}>
            {t('imagingWindow.durationHours', { hours: formatNumber((win.endMs - win.startMs) / 3_600_000, { maximumFractionDigits: 1 }) })}
          </span>
        </div>
      </div>

      {/* The table is wider than a phone, and nothing about a scrollbar-less
          overflow says so, so the hidden columns are named here. */}
      <p className={`mb-1 text-[0.6875rem] sm:hidden ${isDark ? 'text-slate-500' : 'text-slate-500'}`}>
        {t('imagingWindow.swipeHint')}
      </p>
      <div className={embedded ? 'min-h-0 flex-1 overflow-auto' : 'overflow-x-auto'} role="region" aria-label={t('imagingWindow.title')} tabIndex={0}>
        {/* Score is a chart column with a floor on its width, and every column has a floor of its own, so on a wide screen the
            spare room is shared out between them instead of one bar swallowing it. */}
        <table className="w-full min-w-[620px] border-collapse text-xs">
          <thead>
            <tr className={isDark ? 'text-slate-400 border-b border-slate-800' : 'text-slate-500 border-b border-slate-100'}>
              <ColLabel minW="min-w-[6rem]">{t('imagingWindow.colTime')}</ColLabel>
              <ColLabel minW="min-w-[11rem] sm:min-w-[15rem]">{t('imagingWindow.colScore')}</ColLabel>
              <ColLabel minW="min-w-[9rem] sm:min-w-[11rem]">
                <span className="flex items-center gap-1"><CloudSun className="h-3 w-3" />{t('imagingWindow.colClouds')}</span>
              </ColLabel>
              {showMoonCol && (
                <ColLabel minW="min-w-[6rem]">
                  <span className="flex items-center gap-1"><Moon className="h-3 w-3" />{t('imagingWindow.colMoon')}</span>
                </ColLabel>
              )}
              <ColLabel minW="min-w-[7rem]">
                <span className="flex items-center gap-1"><Droplets className="h-3 w-3" />{t('imagingWindow.colHumidity')}</span>
              </ColLabel>
              <ColLabel minW="min-w-[6rem]">
                <span className="flex items-center gap-1"><Wind className="h-3 w-3" />{t('imagingWindow.colWind')}</span>
              </ColLabel>
              <ColLabel minW="min-w-[5.5rem]">{t('imagingWindow.colGusts')}</ColLabel>
              <ColLabel minW="min-w-[5.5rem]">{t('imagingWindow.colTemp')}</ColLabel>
              <ColLabel minW="min-w-[6.5rem]">
                <Tip text={t('imagingWindow.marginNote')} focusable>
                  <span className="cursor-help">{t('imagingWindow.colMargin')}</span>
                </Tip>
              </ColLabel>
              <ColLabel minW="min-w-[6.5rem]">
                <Tip text={t('imagingWindow.upperNote')} focusable>
                  <span className="cursor-help">{t('imagingWindow.colUpperWind')}</span>
                </Tip>
              </ColLabel>
              <ColLabel minW="min-w-[4.5rem]">{t('imagingWindow.colPrecip')}</ColLabel>
            </tr>
          </thead>
          <tbody>
            {windowHours.map((hour, idx) => {
              const vis = scores[idx];
              const hourMs = new Date(hour.time).getTime();
              const moonUp = moonKnown && moonUpAt(hourMs);
              // Below the horizon is stated plainly; an amber illumination
              // figure only ever appears while the Moon is actually up.
              const moonCell = !moonKnown || moonUp
                ? (moonUp && moonIsBright ? amberText : cellText)
                : mutedText;

              return (
                <tr
                  key={hour.time}
                  className={`border-b last:border-b-0 transition-colors ${rowBase} ${idx % 2 === 0 ? '' : rowAlt} ${
                    isDark ? 'hover:bg-slate-800/50' : 'hover:bg-slate-50'
                  }`}
                >
                  <td className={`px-3 py-2.5 font-medium tabular-nums whitespace-nowrap ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
                    {formatTime(hour.time, timeZone)}
                  </td>

                  <td className="px-3 py-2.5">
                    <ScoreChip
                      score={vis.score}
                      label={scoreLabel(vis.score, t)}
                      showLabel={idx === 0 || scoreLabel(vis.score, t) !== scoreLabel(scores[idx - 1].score, t)}
                      isNight={isNight}
                      isDark={isDark}
                    />
                  </td>

                  <td className={`px-3 py-2.5 ${cellText}`}>
                    <CloudBar
                      pct={hour.cloudCover}
                      range={hour.cloudP25 !== undefined && hour.cloudP75 !== undefined ? t('imagingWindow.cloudRange', { low: hour.cloudP25, high: hour.cloudP75 }) : undefined}
                      isDark={isDark}
                    />
                  </td>

                  {showMoonCol && (
                    <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${moonCell}`}>
                      {moonKnown && !moonUp
                        ? t('imagingWindow.moonDown')
                        : `${Math.round(tonight.moonIllumination)}%`}
                    </td>
                  )}

                  <td className={`px-3 py-2.5 tabular-nums ${hour.humidity > 85 ? amberText : cellText}`}>
                    {hour.humidity}%
                  </td>

                  <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${cellText}`}>
                    {formatWind(hour.wind, windUnit)}
                  </td>

                  <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${hour.gusts != null && hour.gusts >= 35 ? amberText : cellText}`}>
                    {hour.gusts != null ? formatWind(hour.gusts, windUnit) : <span className={mutedText}>–</span>}
                  </td>

                  <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${cellText}`}>
                    {formatTemp(hour.temperature, tempUnit)}
                  </td>

                  {/* How far the air is from dew, in the reader's unit. Under 3 degrees C (where the app warns) it is amber with a drop;
                      under 5 it is a softer amber, worth watching, because optics run a few degrees colder than the air on a clear night. */}
                  {(() => {
                    const spreadC = hour.temperature - hour.dewPoint;
                    const risk = vis.dewWarning;
                    const watch = !risk && spreadC < 5;
                    return (
                      <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${risk ? `font-semibold ${amberText}` : watch ? amberText : cellText}`}>
                        <span className="inline-flex items-center gap-1">
                          {risk && <Droplets className="h-3 w-3" aria-label={t('imagingWindow.dewRisk')} />}
                          {Math.round(spreadC * (tempUnit === 'fahrenheit' ? 1.8 : 1))}°
                        </span>
                      </td>
                    );
                  })()}

                  {/* Fast upper wind blurs stars: amber from 150 km/h. */}
                  <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${hour.upperWind != null && hour.upperWind >= 150 ? amberText : cellText}`}>
                    {hour.upperWind != null ? formatWind(hour.upperWind, windUnit) : <span className={mutedText}>–</span>}
                  </td>

                  <td className={`px-3 py-2.5 tabular-nums whitespace-nowrap ${hour.precipProb >= 30 ? amberText : cellText}`}>
                    {Math.round(hour.precipProb)}%
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {/* What the Moon is actually doing, rather than a claim that it is up all
          night: a 90% Moon that set at 22:00 must not be flagged at 03:00. */}
      <div className={`${embedded ? 'shrink-0 pt-2' : 'px-5 py-3'} text-[0.6875rem] border-t ${isDark ? 'border-slate-800 text-slate-400' : 'border-slate-100 text-slate-500'}`}>
        {dewLine && (
          <p className={`mb-1 flex items-center gap-1.5 font-medium ${isDark ? 'text-amber-400' : 'text-accent-700'}`}>
            <Droplets className="h-3 w-3 shrink-0" />
            {dewLine}
          </p>
        )}
        {t('imagingWindow.moonSummary', { percent: Math.round(tonight.moonIllumination) })}
        {moonSingleSpan && (
          <> {t('imagingWindow.moonUpDuring', {
            from: fmtMs(moonSingleSpan[0]),
            to: fmtMs(moonSingleSpan[1]),
          })}</>
        )}
        {moonSplit && (
          <> {t('imagingWindow.moonUpSplit', {
            until: fmtMs(moonSplit.until),
            from: fmtMs(moonSplit.from),
          })}</>
        )}
        {moonKnown && !moonUpSomeTime && <> {t('imagingWindow.moonDownAllWindow')}</>}
        {!moonKnown && <> {t('imagingWindow.moonTimesUnknown')}</>}
        {moonIsBright && moonUpSomeTime && (
          <span className={`ml-1 ${amberText}`}>{t('imagingWindow.brightMoon')}</span>
        )}
      </div>
    </section>
  );
}
