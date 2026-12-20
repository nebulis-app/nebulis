/**
 * The site's sky over the nights (GET /library/sky-background, jjmartres/nebulis#103), from the sky background frame
 * analysis measured on each sub. Nothing here is measured or forecast.
 *
 * One setup at a time (camera, focal length, filter): a sky value only compares within one. Each night is a dot at
 * its height in magnitudes brighter than the setup's darkest moonless night. Moonless nights are filled in the page
 * accent, nights whose value rests on Moon-lit or twilight frames are hollow and neutral, so the eye reads the site's
 * own glow from the filled dots and sees what the Moon costs from the hollow ones. Every dot gives its detail on hover
 * or keyboard focus, and a table carries the same numbers for screen readers.
 */
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getSkyBackground, type SkyTrendNight, type SkyTrendSetup } from '../../lib/api/planner';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { Select } from '../ui/Select';

interface Props {
  siteId: string | null;
  isDark: boolean;
  /** The page accent (hex), already adjusted for night/space themes. */
  accent: string;
}

const W = 720;
const H = 220;
/** The plot sits above a Moon strip (MOON_H tall) and the month labels. */
const MOON_H = 9;
const PAD = { left: 52, right: 16, top: 18, bottom: 34 };
/** Factors the brightness axis may label, as "×2". */
const FACTORS = [1, 2, 5, 10, 20, 50, 100];

function dayLabel(date: string, options: Intl.DateTimeFormatOptions): string {
  return formatDate(new Date(`${date}T12:00:00Z`), { ...options, timeZone: 'UTC' });
}

const dayOf = (night: string) => Date.parse(`${night}T12:00:00Z`) / 86_400_000;
const mag = (m: number) => `${m > 0 ? '+' : ''}${formatNumber(m, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Magnitudes to "how many times as bright": 2.5 mag is 10×. */
const factorOf = (m: number) => 10 ** (0.4 * m);
const magOf = (f: number) => 2.5 * Math.log10(f);
const factorText = (f: number) => formatNumber(f, { maximumFractionDigits: f < 10 ? 1 : 0 });
/** The Moon's lit fraction at noon UTC of a day, from the mean synodic month: close enough to shade a strip. */
const moonLit = (day: number) => {
  const phase = (((day - 10_962.76) / 29.530588853) % 1 + 1) % 1; // day 0 = 1970-01-01; new Moon 2000-01-06 18:14 UTC (day 10 962.76)
  return (1 - Math.cos(2 * Math.PI * phase)) / 2;
};
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const h = Math.floor(v.length / 2);
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
};

export function SkyBackgroundTrend({ siteId, isDark, accent }: Props) {
  const { t } = useTranslation('forecast');
  const { data, isLoading, isError } = useQuery({
    queryKey: ['sky-background', siteId],
    queryFn: () => getSkyBackground(siteId),
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const [picked, setPicked] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);

  const surface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const primary = isDark ? 'text-slate-100' : 'text-slate-800';
  const grid = isDark ? '#334155' : '#e2e8f0';
  const neutral = isDark ? '#7b93b3' : '#94a3b8';

  const setups = data && Array.isArray(data.setups) ? data.setups : [];
  const setup: SkyTrendSetup | undefined = setups.find(s => s.key === picked) ?? setups[0];
  const nights = setup?.nights.filter(n => n.magnitudesBrighter !== null) ?? [];
  const moonless = nights.filter(n => n.moonless);
  const darkestNight = setup?.darkest?.night ?? null;
  const shown = nights.find(n => n.night === focus) ?? nights.find(n => n.night === darkestNight) ?? null;

  const setupLabel = (s: SkyTrendSetup) => [
    s.filter ?? t('skyBackground.noFilter'),
    s.camera,
    s.focal !== null ? t('skyBackground.focal', { focal: Math.round(s.focal) }) : null,
    s.gain !== null ? t('skyBackground.gain', { gain: s.gain }) : null,
  ].filter(Boolean).join(' · ');

  const unit = (s: SkyTrendSetup) => t(s.unit === 'e/s/arcsec2' ? 'skyBackground.unitElectrons' : 'skyBackground.unitAdu');

  const describe = (n: SkyTrendNight): string => {
    const parts = [
      n.magnitudesBrighter === 0 ? t('skyBackground.isDarkest')
        : t('skyBackground.brighter', { factor: factorText(factorOf(n.magnitudesBrighter ?? 0)), mag: mag(n.magnitudesBrighter ?? 0) }),
      `${formatNumber(n.value, { maximumSignificantDigits: 3 })} ${setup ? unit(setup) : ''}`,
      n.moonless ? t('skyBackground.fromMoonless', { count: n.moonlessFrames, total: n.frames }) : t('skyBackground.fromAll', { count: n.frames }),
      t('skyBackground.moon', { up: pct(n.moonUp), lit: n.moonIllumination !== null ? pct(n.moonIllumination) : '–' }),
    ];
    if (n.targetAltitude !== null) parts.push(t('skyBackground.altitude', { alt: Math.round(n.targetAltitude) }));
    return parts.join(' · ');
  };

  // Scales: the first to the last night across (a day of margin each side); up the side, how many times as bright as
  // the darkest moonless night, on a magnitude (log) scale so ×2 and ×10 keep their real spacing.
  const first = nights.length > 0 ? dayOf(nights[0].night) - 1 : 0;
  const last = nights.length > 0 ? dayOf(nights[nights.length - 1].night) + 1 : 1;
  const span = Math.max(1, last - first);
  const brightest = Math.max(0, ...nights.map(n => n.magnitudesBrighter ?? 0));
  const shownFactors = FACTORS.filter(f => f === 1 || magOf(f) <= brightest + 0.3);
  const top = Math.max(magOf(2), brightest, magOf(shownFactors[shownFactors.length - 1])) * 1.06;
  const plotBottom = H - PAD.bottom;
  const xAt = (day: number) => PAD.left + ((day - first) / span) * (W - PAD.left - PAD.right);
  const x = (night: string) => xAt(dayOf(night));
  const y = (m: number) => plotBottom - (Math.max(0, m) / top) * (plotBottom - PAD.top);
  const days = Array.from({ length: Math.round(span) }, (_, i) => Math.floor(first) + i);
  const months = days.filter(d => new Date(d * 86_400_000).getUTCDate() === 1);
  const dayWidth = (W - PAD.left - PAD.right) / span;
  // The usual moonless sky: the band the moonless nights fall in, once there are a few.
  const moonlessMags = moonless.map(n => n.magnitudesBrighter ?? 0);
  const band = moonlessMags.length >= 3 ? { low: Math.min(...moonlessMags), high: Math.max(...moonlessMags) } : null;

  /** What the chart says, in a sentence or two, before anyone reads it. */
  const headline = (): string[] => {
    const lines: string[] = [];
    if (band) {
      const spread = formatNumber(band.high - band.low, { minimumFractionDigits: 1, maximumFractionDigits: 1 });
      lines.push(t(band.high - band.low <= 0.5 ? 'skyBackground.headlineSteady' : 'skyBackground.headlineVaries', { spread }));
    }
    const fullMoon = nights.filter(n => !n.moonless && n.moonUp >= 0.5 && (n.moonIllumination ?? 0) >= 0.7).map(n => n.magnitudesBrighter ?? 0);
    if (fullMoon.length > 0) lines.push(t('skyBackground.headlineMoon', { factor: factorText(Math.round(factorOf(median(fullMoon)))) }));
    return lines;
  };

  const summary = (): string | null => {
    if (!setup) return null;
    if (setup.trend) {
      const key = Math.abs(setup.trend.magnitudesPerYear) < 0.05 ? 'skyBackground.trendFlat'
        : setup.trend.magnitudesPerYear > 0 ? 'skyBackground.trendBrighter' : 'skyBackground.trendDarker';
      return t(key, { mag: formatNumber(Math.abs(setup.trend.magnitudesPerYear), { maximumFractionDigits: 2 }), count: setup.trend.nights, months: Math.round(setup.trend.days / 30.4) });
    }
    if (moonless.length === 0) return t('skyBackground.noMoonless');
    const days = Math.round(dayOf(moonless[moonless.length - 1].night) - dayOf(moonless[0].night));
    return t('skyBackground.noTrend', { count: moonless.length, days });
  };

  if (isError) return null;

  return (
    <section className={`rounded-2xl border p-5 ${surface}`} aria-labelledby="sky-background-title">
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <h2 id="sky-background-title" className={`font-display text-lg font-semibold ${primary}`}>{t('skyBackground.title')}</h2>
        {data && setups.length > 0 && (
          <span className={`text-xs ${muted}`}>{t('skyBackground.basis', { count: data.nights, frames: data.frames })}</span>
        )}
      </div>
      <p className={`mt-1 text-sm ${muted}`}>{t('skyBackground.lead')}</p>

      {isLoading && <p className={`mt-4 text-sm ${muted}`}>{t('skyBackground.loading')}</p>}
      {!isLoading && setups.length === 0 && <p className={`mt-4 text-sm ${muted}`}>{t('skyBackground.empty')}</p>}

      {setup && (
        <>
          {headline().length > 0 && (
            <p className={`mt-3 text-base font-medium ${primary}`}>{headline().join(' ')}</p>
          )}
          {setups.length > 1 && (
            <label className={`mt-4 flex flex-wrap items-center gap-2 text-sm ${muted}`}>
              {t('skyBackground.setupLabel')}
              <Select
                size="sm"
                isDark={isDark}
                className="w-auto max-w-full"
                value={setup.key}
                onChange={e => { setPicked(e.target.value); setFocus(null); }}
              >
                {setups.map(s => (
                  <option key={s.key} value={s.key}>{t('skyBackground.setupOption', { label: setupLabel(s), count: s.nights.length })}</option>
                ))}
              </Select>
            </label>
          )}
          {setups.length === 1 && <p className={`mt-4 text-sm ${muted}`}>{setupLabel(setup)}</p>}

          <div className="mt-3 overflow-x-auto">
            <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[32rem]" role="group" aria-label={t('skyBackground.chartLabel', { setup: setupLabel(setup) })}>
              {band && (
                <g aria-hidden="true">
                  <rect x={PAD.left} width={W - PAD.left - PAD.right} y={y(band.high) - 4} height={Math.max(8, y(band.low) - y(band.high) + 8)}
                    rx={4} fill={accent} opacity={isDark ? 0.14 : 0.12} />
                  <text x={W - PAD.right - 6} y={y(band.high) - 8} textAnchor="end" fontSize={8.5} fill={neutral}>{t('skyBackground.usualBand')}</text>
                </g>
              )}
              {shownFactors.map(f => (
                <g key={f} aria-hidden="true">
                  <line x1={PAD.left} x2={W - PAD.right} y1={y(magOf(f))} y2={y(magOf(f))} stroke={grid} strokeWidth={1} />
                  <text x={PAD.left - 8} y={y(magOf(f)) + 3} textAnchor="end" fontSize={8.5} fill={neutral}>{`×${formatNumber(f)}`}</text>
                </g>
              ))}
              <text x={PAD.left - 8} y={PAD.top - 6} textAnchor="end" fontSize={8.5} fill={neutral} aria-hidden="true">{t('skyBackground.axisUp')}</text>
              {/* The Moon, day by day: the higher dots fall where it is full. */}
              <g aria-hidden="true">
                <text x={PAD.left - 8} y={plotBottom + 6 + MOON_H - 1} textAnchor="end" fontSize={8.5} fill={neutral}>{t('skyBackground.moonStrip')}</text>
                {days.map(d => (
                  <rect key={d} x={xAt(d + 0.5) - dayWidth / 2} width={dayWidth + 0.5} y={plotBottom + 6} height={MOON_H}
                    fill={isDark ? '#e2e8f0' : '#64748b'} opacity={0.08 + 0.72 * moonLit(d + 0.5)} />
                ))}
                {months.map(d => (
                  <g key={d}>
                    <line x1={xAt(d)} x2={xAt(d)} y1={PAD.top} y2={plotBottom + 6 + MOON_H} stroke={grid} strokeWidth={1} strokeDasharray="2 3" />
                    <text x={xAt(d) + 3} y={plotBottom + 6 + MOON_H + 11} fontSize={8.5} fill={neutral}>
                      {formatDate(new Date(d * 86_400_000), { month: 'short', ...(span > 300 && new Date(d * 86_400_000).getUTCMonth() === 0 ? { year: 'numeric' } : {}), timeZone: 'UTC' })}
                    </text>
                  </g>
                ))}
              </g>
              {nights.map(n => {
                const cx = x(n.night);
                const cy = y(n.magnitudesBrighter ?? 0);
                const on = shown?.night === n.night;
                return (
                  <g
                    key={n.night}
                    tabIndex={0}
                    role="img"
                    aria-label={`${dayLabel(n.night, { day: 'numeric', month: 'long', year: 'numeric' })}: ${describe(n)}`}
                    onMouseEnter={() => setFocus(n.night)}
                    onFocus={() => setFocus(n.night)}
                    onBlur={() => setFocus(null)}
                    className="cursor-default outline-none"
                  >
                    {/* The hit target is larger than the dot. */}
                    <circle cx={cx} cy={cy} r={11} fill="transparent" />
                    <circle
                      cx={cx}
                      cy={cy}
                      r={on ? 6 : 4.5}
                      fill={n.moonless ? accent : isDark ? '#0f172a' : '#ffffff'}
                      stroke={n.moonless ? (isDark ? '#0f172a' : '#ffffff') : neutral}
                      strokeWidth={2}
                    />
                  </g>
                );
              })}
            </svg>
          </div>

          <div className={`mt-2 flex flex-wrap gap-x-5 gap-y-1 text-xs ${muted}`} aria-hidden="true">
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full" style={{ backgroundColor: accent }} />{t('skyBackground.legendMoonless')}
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="inline-block h-2.5 w-2.5 rounded-full border-2" style={{ borderColor: neutral }} />{t('skyBackground.legendMoon')}
            </span>
          </div>

          {shown && (
            <p className={`mt-3 text-sm ${muted}`} aria-live="polite">
              <span className={`font-medium ${primary}`}>{dayLabel(shown.night, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' })}</span>
              {' · '}{describe(shown)}
            </p>
          )}
          <p className={`mt-2 text-sm ${primary}`}>{summary()}</p>

          <div className="sr-only">
            <table>
              <caption>{t('skyBackground.chartLabel', { setup: setupLabel(setup) })}</caption>
              <thead>
                <tr>
                  <th scope="col">{t('skyBackground.colNight')}</th>
                  <th scope="col">{t('skyBackground.colBrighter')}</th>
                  <th scope="col">{t('skyBackground.colMoonless')}</th>
                  <th scope="col">{t('skyBackground.colMoon')}</th>
                </tr>
              </thead>
              <tbody>
                {nights.map(n => (
                  <tr key={n.night}>
                    <th scope="row">{dayLabel(n.night, { day: 'numeric', month: 'long', year: 'numeric' })}</th>
                    <td>{mag(n.magnitudesBrighter ?? 0)}</td>
                    <td>{n.moonless ? t('skyBackground.yes') : t('skyBackground.no')}</td>
                    <td>{pct(n.moonUp)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </section>
  );
}
