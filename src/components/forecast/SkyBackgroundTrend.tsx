/**
 * The site's sky over the nights (GET /library/sky-background), from the sky background frame analysis measured on each
 * sub. Nothing here is measured or forecast.
 *
 * Drawn like the night ribbon, so the page reads as one: a dark sky band across the weeks, lighter where the Moon was
 * full, with the full Moons marked as pills on top. One line runs through the imaged nights, higher and warmer as the
 * sky was brighter, on a magnitude scale against the setup's darkest moonless night. Pointing or tapping anywhere on the
 * chart picks the nearest night, so nights a few pixels apart can still be reached; the arrow keys step through them.
 *
 * One setup at a time (camera, focal length, filter): a sky value only compares within one. The card opens on a setup
 * whose filter lets city light through, because a light pollution or narrowband filter hides most of what this is about.
 */
import { useId, useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Info } from 'lucide-react';
import { getSkyBackground, type SkyTrendNight, type SkyTrendSetup } from '../../lib/api/planner';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { scoreHex } from '../../lib/forecastScore';
import { bandForFilterName } from '../../lib/filterBands';
import { mulberry32 } from '../../lib/seededRandom';
import { useMeasuredWidth } from '../../hooks/useMeasuredWidth';
import { useTheme } from '../../hooks/useTheme';
import { QueryFailure } from '../ui/QueryFailure';
import { Select } from '../ui/Select';
import { Tip } from '../ui/Tip';

interface Props {
  siteId: string | null;
  isDark: boolean;
}

const DAY_MS = 86_400_000;
const PAD_X = 14;
const MOON_Y = 6;
const MOON_H = 14;
const SKY_TOP = MOON_Y + MOON_H + 10;
const MIN_WIDTH = 240;
/** Nights further apart than this are not joined by the line: it would draw a sky nobody measured. */
const GAP_DAYS = 12;

const dayOf = (night: string) => Date.parse(`${night}T12:00:00Z`) / DAY_MS;
const dayDate = (day: number) => new Date(day * DAY_MS);
const nightDate = (night: string) => new Date(`${night}T12:00:00Z`);
const mag = (m: number) => `${m > 0 ? '+' : ''}${formatNumber(m, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const pct = (x: number) => `${Math.round(x * 100)}%`;
/** Magnitudes to "how many times as bright": 2.5 mag is 10×. */
const factorOf = (m: number) => 10 ** (0.4 * m);
const magOf = (f: number) => 2.5 * Math.log10(f);
const factorText = (f: number) => formatNumber(f, { maximumFractionDigits: f < 10 ? 1 : 0 });
/** The Moon's lit fraction at a day (days since 1970, UTC), from the mean synodic month: close enough to shade a sky. */
const moonLit = (day: number) => {
  const phase = (((day - 10_962.76) / 29.530588853) % 1 + 1) % 1; // new Moon 2000-01-06 18:14 UTC
  return (1 - Math.cos(2 * Math.PI * phase)) / 2;
};
const median = (xs: number[]) => {
  const v = [...xs].sort((a, b) => a - b);
  const h = Math.floor(v.length / 2);
  return v.length % 2 ? v[h] : (v[h - 1] + v[h]) / 2;
};
/** The page's score colors, so a dark sky reads green and a bright one red, as on the ribbon. */
const skyHex = (m: number, isNight: boolean) => scoreHex(Math.max(0, Math.min(100, Math.round(100 - m * 36))), isNight);
/** The sky band: deep where the Moon was new, a moonlit gray-blue where it was full. */
const bandColor = (lit: number, isNight: boolean) => {
  const [a, b] = isNight ? [[14, 6, 8], [58, 22, 26]] : [[9, 13, 28], [54, 66, 92]];
  return `rgb(${a.map((c, i) => Math.round(c + (b[i] - c) * lit)).join(',')})`;
};
/** Moonless nights a setup needs before the card opens on it. */
const ENOUGH_MOONLESS = 3;
/** Below this width the picked night is told under the chart: a floating box would cover most of it. */
const POPOVER_FROM = 560;
const hidesCityLight = (s: SkyTrendSetup) => bandForFilterName(s.filter) === 'narrowband';
/** The setup that says most about the site. The server lists the one with the most nights first. */
const openingSetup = (setups: SkyTrendSetup[]): SkyTrendSetup | undefined =>
  setups.find(s => !hidesCityLight(s) && s.nights.filter(n => n.moonless).length >= ENOUGH_MOONLESS) ?? setups[0];

export function SkyBackgroundTrend({ siteId, isDark }: Props) {
  const { t } = useTranslation('forecast');
  const { isNight } = useTheme();
  const onLight = !isDark && !isNight;
  const query = useQuery({
    queryKey: ['sky-background', siteId],
    queryFn: () => getSkyBackground(siteId),
    staleTime: 10 * 60_000,
    retry: 1,
  });
  const { data, isLoading } = query;
  const [picked, setPicked] = useState<string | null>(null);
  const [focus, setFocus] = useState<string | null>(null);
  const hasChart = Boolean(data && Array.isArray(data.setups) && data.setups.length > 0);
  const [ref, measured] = useMeasuredWidth<HTMLDivElement>(hasChart);
  // Before the first measurement (and in tests, which have no layout), draw at a fixed width.
  const width = measured >= MIN_WIDTH ? measured : 720;
  const H = Math.round(Math.min(240, Math.max(190, width * 0.18)));
  const RAIL_Y = H - 34;
  const SKY_BOTTOM = RAIL_Y - 14;
  const LABEL_Y = H - 10;

  const gid = `sky${useId().replace(/[^a-zA-Z0-9]/g, '')}`;
  const stars = useMemo(() => {
    const rnd = mulberry32(20261220);
    return Array.from({ length: 140 }, () => ({ fx: rnd(), fy: rnd(), r: rnd() < 0.85 ? 0.7 : 1.2, base: 0.25 + rnd() * 0.6 }));
  }, []);

  const surface = isDark ? 'bg-slate-900 border-slate-800' : 'bg-white border-slate-200';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const secondary = isDark ? 'text-slate-300' : 'text-slate-600';
  const primary = isDark ? 'text-slate-100' : 'text-slate-800';
  const ink = isNight ? '#e63b3b' : 'rgba(255,255,255,0.7)';
  const railInk = isNight ? '#cc3434' : onLight ? '#475569' : 'rgba(255,255,255,0.6)';

  const setups = data && Array.isArray(data.setups) ? data.setups : [];
  const setup: SkyTrendSetup | undefined = setups.find(s => s.key === picked) ?? openingSetup(setups);
  const nights = setup?.nights.filter(n => n.magnitudesBrighter !== null) ?? [];
  const moonless = nights.filter(n => n.moonless);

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

  // Scales: from a few days before the first night to a few days after the last; up the band, magnitudes brighter
  // than the darkest moonless night, so ×2 and ×10 keep their real spacing.
  const first = nights.length > 0 ? dayOf(nights[0].night) - 3 : 0;
  const last = nights.length > 0 ? dayOf(nights[nights.length - 1].night) + 3 : 1;
  const span = Math.max(1, last - first);
  const top = Math.max(magOf(3), ...nights.map(n => n.magnitudesBrighter ?? 0)) * 1.12;
  const xAt = (day: number) => PAD_X + ((day - first) / span) * (width - PAD_X * 2);
  const x = (night: string) => xAt(dayOf(night));
  const innerTop = SKY_TOP + 26;
  const innerBottom = SKY_BOTTOM - 20;
  const y = (m: number) => innerBottom - (Math.max(0, m) / top) * (innerBottom - innerTop);

  // The band's color, a stop every two days; the full Moons as pills; the months as dividers.
  const bandStops = Array.from({ length: Math.ceil(span / 2) + 1 }, (_, i) => {
    const day = first + Math.min(span, i * 2);
    return { offset: (day - first) / span, color: bandColor(moonLit(day), isNight) };
  });
  const fullMoons: { from: number; to: number }[] = [];
  for (let d = Math.floor(first); d <= Math.ceil(last); d++) {
    if (moonLit(d) < 0.75) continue;
    const open = fullMoons[fullMoons.length - 1];
    if (open && open.to === d - 1) open.to = d;
    else fullMoons.push({ from: d, to: d });
  }
  const months: number[] = [];
  for (let d = Math.ceil(first); d <= Math.floor(last); d++) if (dayDate(d).getUTCDate() === 1) months.push(d);

  /** A month's name, with its year where the room allows, or nothing. */
  const monthLabel = (day: number, room: number): string | null => {
    const fits = (text: string) => text.length * 8.5 + 10 <= room;
    const withYear = formatDate(dayDate(day), { month: 'short', year: 'numeric', timeZone: 'UTC' }).toUpperCase();
    const alone = formatDate(dayDate(day), { month: 'short', timeZone: 'UTC' }).toUpperCase();
    return fits(withYear) ? withYear : fits(alone) ? alone : null;
  };

  // The line: smooth through each run of nights close enough together, its color changing along the way.
  const runs: SkyTrendNight[][] = [];
  for (const n of nights) {
    const run = runs[runs.length - 1];
    if (run && dayOf(n.night) - dayOf(run[run.length - 1].night) <= GAP_DAYS) run.push(n);
    else runs.push([n]);
  }
  const smooth = (pts: [number, number][]) => {
    if (pts.length === 1) return `M${pts[0][0] - 4},${pts[0][1]} L${pts[0][0] + 4},${pts[0][1]}`;
    let d = `M${pts[0][0]},${pts[0][1]}`;
    for (let i = 1; i < pts.length; i++) {
      const [x0, y0] = pts[i - 1];
      const [x1, y1] = pts[i];
      const cx = (x0 + x1) / 2;
      d += ` C${cx},${y0} ${cx},${y1} ${x1},${y1}`;
    }
    return d;
  };
  const lineStops = nights.map(n => ({ offset: (dayOf(n.night) - first) / span, color: skyHex(n.magnitudesBrighter ?? 0, isNight) }));

  /** What the chart says, in a sentence or two. */
  const headline = (): string | null => {
    const lines: string[] = [];
    const mags = moonless.map(n => n.magnitudesBrighter ?? 0);
    if (mags.length >= 3) {
      const spread = Math.max(...mags) - Math.min(...mags);
      lines.push(t(spread <= 0.5 ? 'skyBackground.headlineSteady' : 'skyBackground.headlineVaries',
        { spread: formatNumber(spread, { minimumFractionDigits: 1, maximumFractionDigits: 1 }) }));
    }
    const fullMoon = nights.filter(n => !n.moonless && n.moonUp >= 0.5 && (n.moonIllumination ?? 0) >= 0.7).map(n => n.magnitudesBrighter ?? 0);
    if (fullMoon.length > 0) {
      const factor = factorText(Math.round(factorOf(median(fullMoon))));
      lines.push(setup?.filter ? t('skyBackground.headlineMoonFilter', { factor, filter: setup.filter }) : t('skyBackground.headlineMoon', { factor }));
    }
    return lines.length > 0 ? lines.join(' ') : null;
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

  const active = nights.find(n => n.night === focus) ?? null;
  /** The night told under the chart on a phone: the one tapped, else the latest. */
  const told = active ?? nights[nights.length - 1];
  const activeIndex = active ? nights.indexOf(active) : -1;
  const line = headline();

  const pickNearest = (e: PointerEvent<HTMLDivElement>) => {
    const at = e.clientX - e.currentTarget.getBoundingClientRect().left;
    const nearest = nights.reduce<SkyTrendNight | null>((best, n) => (!best || Math.abs(x(n.night) - at) < Math.abs(x(best.night) - at) ? n : best), null);
    setFocus(nearest?.night ?? null);
  };
  const onKeyDown = (e: KeyboardEvent) => {
    const next = e.key === 'ArrowRight' || e.key === 'ArrowUp' ? activeIndex + 1
      : e.key === 'ArrowLeft' || e.key === 'ArrowDown' ? Math.max(0, activeIndex - 1)
      : e.key === 'Home' ? 0
      : e.key === 'End' ? nights.length - 1
      : -1;
    if (next < 0) return;
    e.preventDefault();
    setFocus(nights[Math.min(next, nights.length - 1)]?.night ?? null);
  };
  const nightDateText = (n: SkyTrendNight) => formatDate(nightDate(n.night), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });
  const brightness = (n: SkyTrendNight) => (n.magnitudesBrighter === 0 ? t('skyBackground.tipDarkest')
    : t('skyBackground.tipBrighter', { factor: factorText(factorOf(n.magnitudesBrighter ?? 0)) }));
  const moonText = (n: SkyTrendNight) => (n.moonless ? t('skyBackground.tipNoMoon')
    : t('skyBackground.tipMoon', { lit: n.moonIllumination !== null ? pct(n.moonIllumination) : '–' }));
  // Day numbers under the rail only where they have room.
  const minGap = nights.reduce((g, n, i) => (i === 0 ? g : Math.min(g, x(n.night) - x(nights[i - 1].night))), Infinity);
  const showDays = minGap >= 20;
  const fullMoonLabel = t('skyBackground.fullMoon');
  const lineInk = isNight ? 'rgba(204,51,51,' : 'rgba(255,255,255,';

  return (
    <section className={`rounded-2xl border p-5 ${surface}`} aria-labelledby="sky-background-title">
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="flex items-center gap-1.5">
          <h2 id="sky-background-title" className={`font-display text-lg font-semibold ${primary}`}>{t('skyBackground.title')}</h2>
          <Tip text={t('skyBackground.tip')} focusable className={`-m-1 inline-flex shrink-0 cursor-help items-center rounded-full p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${muted}`}>
            <span className="sr-only">{t('skyBackground.about')}</span>
            <Info className="h-4 w-4" aria-hidden="true" />
          </Tip>
        </div>
        {setups.length > 1 && setup && (
          <Select
            size="sm"
            isDark={isDark}
            className="w-auto max-w-full"
            aria-label={t('skyBackground.setupLabel')}
            value={setup.key}
            onChange={e => { setPicked(e.target.value); setFocus(null); }}
          >
            {setups.map(s => (
              <option key={s.key} value={s.key}>{t('skyBackground.setupOption', { label: setupLabel(s), count: s.nights.length })}</option>
            ))}
          </Select>
        )}
        {setups.length === 1 && setup && <span className={`text-xs ${muted}`}>{setupLabel(setup)}</span>}
      </div>

      {isLoading && <p className={`mt-2 text-sm ${muted}`}>{t('skyBackground.loading')}</p>}
      <QueryFailure queries={[query]} compact />
      {data && setups.length === 0 && <p className={`mt-2 text-sm ${muted}`}>{t('skyBackground.empty')}</p>}

      {setup && (
        <>
          {line && <p className={`mt-1 text-sm ${secondary}`}>{line}</p>}
          {hidesCityLight(setup) && <p className={`mt-1 text-sm ${muted}`}>{t('skyBackground.cityLightHidden')}</p>}

          <div
            ref={ref}
            role="slider"
            tabIndex={0}
            aria-label={t('skyBackground.chartLabel', { setup: setupLabel(setup) })}
            aria-valuemin={1}
            aria-valuemax={Math.max(1, nights.length)}
            aria-valuenow={activeIndex + 1 || 1}
            aria-valuetext={active ? `${nightDateText(active)}: ${describe(active)}` : line ?? summary() ?? undefined}
            className="relative mt-4 w-full touch-pan-y select-none rounded-2xl outline-none focus-visible:ring-2 focus-visible:ring-accent-500"
            onKeyDown={onKeyDown}
            onPointerDown={pickNearest}
            onPointerMove={e => { if (e.pointerType === 'mouse') pickNearest(e); }}
            onPointerLeave={e => { if (e.pointerType === 'mouse') setFocus(null); }}
          >
            <svg width="100%" viewBox={`0 0 ${width} ${H}`} className="block" aria-hidden="true">
              <defs>
                <linearGradient id={`${gid}-band`} x1="0" y1="0" x2="1" y2="0">
                  {bandStops.map(s => <stop key={s.offset} offset={s.offset} stopColor={s.color} />)}
                </linearGradient>
                <linearGradient id={`${gid}-line`} gradientUnits="userSpaceOnUse" x1={PAD_X} y1="0" x2={width - PAD_X} y2="0">
                  {lineStops.map(s => <stop key={s.offset} offset={s.offset} stopColor={s.color} />)}
                </linearGradient>
                <filter id={`${gid}-glow`} x="-50%" y="-50%" width="200%" height="200%">
                  <feGaussianBlur stdDeviation="4" result="b" />
                  <feMerge><feMergeNode in="b" /><feMergeNode in="SourceGraphic" /></feMerge>
                </filter>
                <clipPath id={`${gid}-clip`}>
                  <rect x={PAD_X} y={SKY_TOP} width={width - PAD_X * 2} height={SKY_BOTTOM - SKY_TOP} rx="12" />
                </clipPath>
              </defs>

              {/* Sky band, lighter where the Moon was full, its stars washed out there. */}
              <rect x={PAD_X} y={SKY_TOP} width={width - PAD_X * 2} height={SKY_BOTTOM - SKY_TOP} rx="12" fill={`url(#${gid}-band)`} />
              <g clipPath={`url(#${gid}-clip)`} aria-hidden="true">
                {stars.map((s, i) => {
                  const o = s.base * Math.pow(1 - moonLit(first + s.fx * span), 2);
                  if (o < 0.04) return null;
                  return <circle key={i} cx={PAD_X + s.fx * (width - PAD_X * 2)} cy={SKY_TOP + s.fy * (SKY_BOTTOM - SKY_TOP)} r={s.r}
                    fill={isNight ? '#cc3333' : '#ffffff'} opacity={o} />;
                })}
                {/* The darkest moonless sky: everything is measured from it. */}
                <line x1={PAD_X} x2={width - PAD_X} y1={y(0)} y2={y(0)} stroke={`${lineInk}0.22)`} strokeDasharray="3 4" />
                <text x={width - PAD_X - 10} y={y(0) + 14} textAnchor="end" fontSize="10" fontWeight="600" letterSpacing="0.12em"
                  fill={ink} style={{ textTransform: 'uppercase' }}>{t('skyBackground.darkestLine')}</text>
                {months.map((d, i) => (
                  <g key={d}>
                    <line x1={xAt(d)} x2={xAt(d)} y1={SKY_TOP} y2={SKY_BOTTOM} stroke={`${lineInk}0.28)`} strokeDasharray="2 4" />
                    {monthLabel(d, (months[i + 1] !== undefined ? xAt(months[i + 1]) : width - PAD_X) - xAt(d)) && (
                      <text x={xAt(d) + 6} y={SKY_TOP + 15} fontSize="11" fontWeight="600" letterSpacing="0.06em" fill={ink}>
                        {monthLabel(d, (months[i + 1] !== undefined ? xAt(months[i + 1]) : width - PAD_X) - xAt(d))}
                      </text>
                    )}
                  </g>
                ))}
                {runs.map(run => (
                  <path key={run[0].night} d={smooth(run.map(n => [x(n.night), y(n.magnitudesBrighter ?? 0)]))} fill="none"
                    stroke={`url(#${gid}-line)`} strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round" filter={`url(#${gid}-glow)`} />
                ))}
                {active && (
                  <line x1={x(active.night)} x2={x(active.night)} y1={SKY_TOP} y2={SKY_BOTTOM} stroke={`${lineInk}0.65)`} strokeDasharray="2 3" />
                )}
              </g>
              <rect x={PAD_X} y={SKY_TOP} width={width - PAD_X * 2} height={SKY_BOTTOM - SKY_TOP} rx="12" fill="none"
                stroke={`${lineInk}0.10)`} aria-hidden="true" />

              {/* Full Moons, as the ribbon marks the Moon's hours. */}
              {fullMoons.map(f => {
                const x0 = xAt(Math.max(first, f.from - 0.5));
                const w = Math.max(MOON_H, xAt(Math.min(last, f.to + 0.5)) - x0);
                const moonFill = isNight ? 'rgba(204,51,51,0.95)' : onLight ? '#9a5b00' : 'rgba(253,246,227,0.95)';
                // Without room for its name a pill reads as a switch, so only the Moon is drawn.
                if (w <= MOON_H + 14 + fullMoonLabel.length * 8.5) {
                  return <circle key={f.from} cx={x0 + w / 2} cy={MOON_Y + MOON_H / 2} r="4.5" fill={moonFill} aria-hidden="true" />;
                }
                return (
                  <g key={f.from} aria-hidden="true">
                    <rect x={x0} y={MOON_Y} width={w} height={MOON_H} rx={MOON_H / 2}
                      fill={isNight ? 'rgba(204,51,51,0.20)' : onLight ? 'rgba(217,119,6,0.16)' : 'rgba(250,224,158,0.20)'}
                      stroke={isNight ? 'rgba(204,51,51,0.42)' : onLight ? 'rgba(180,83,9,0.45)' : 'rgba(250,224,158,0.42)'} />
                    <circle cx={x0 + MOON_H / 2} cy={MOON_Y + MOON_H / 2} r="3.5" fill={moonFill} />
                    <text x={x0 + MOON_H + 4} y={MOON_Y + MOON_H - 4} fontSize="10" fontWeight="600" letterSpacing="0.12em"
                      fill={isNight ? '#e63b3b' : onLight ? '#7d4a00' : 'rgba(253,246,227,0.9)'} style={{ textTransform: 'uppercase' }}>
                      {fullMoonLabel}
                    </text>
                  </g>
                );
              })}

              {/* The nights, on the rail. */}
              {nights.map(n => {
                const cx = x(n.night);
                const on = active?.night === n.night;
                return (
                  <g key={n.night}>
                    <circle cx={cx} cy={RAIL_Y} r={on ? 5 : 3} fill={skyHex(n.magnitudesBrighter ?? 0, isNight)} />
                    {(showDays || on) && (
                      <text x={cx} y={LABEL_Y} textAnchor="middle" fontSize="11" fill={railInk} fontWeight={on ? 600 : 400}>
                        {formatDate(nightDate(n.night), { day: 'numeric', timeZone: 'UTC' })}
                      </text>
                    )}
                  </g>
                );
              })}
            </svg>

            {active && width >= POPOVER_FROM && (
              <div
                className="pointer-events-none absolute z-10 min-w-32 -translate-x-1/2 rounded-2xl bg-slate-950/85 px-3 py-2 text-center
                  shadow-xl ring-1 ring-inset ring-white/15 backdrop-blur-md"
                style={{ left: Math.min(width - 80, Math.max(80, x(active.night))), top: SKY_TOP + 26 }}
              >
                <div className="text-[0.6875rem] font-medium text-white/60">
                  {formatDate(nightDate(active.night), { weekday: 'short', day: 'numeric', month: 'short', timeZone: 'UTC' })}
                </div>
                <div className="font-display text-xl font-bold leading-tight tabular-nums"
                  style={{ color: skyHex(active.magnitudesBrighter ?? 0, isNight) }}>
                  {brightness(active)}
                </div>
                <div className="mt-0.5 text-[0.6875rem] text-white/60">{moonText(active)}</div>
              </div>
            )}
          </div>

          {width < POPOVER_FROM && told && (
            <p className={`mt-1 text-center text-sm tabular-nums ${primary}`} aria-hidden="true">
              {`${formatDate(nightDate(told.night), { day: 'numeric', month: 'short', timeZone: 'UTC' })} · ${brightness(told)} · ${moonText(told)}`}
            </p>
          )}

          <p className={`mt-2 text-xs ${muted}`}>{summary()}</p>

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
                    <th scope="row">{nightDateText(n)}</th>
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
