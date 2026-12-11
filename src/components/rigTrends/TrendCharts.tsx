/**
 * The two charts of a rig's trends, drawn in SVG like the app's other charts: a value night after night with the
 * maintenance entries as dashed lines (so the effect of an intervention shows), and one quantity against another with
 * an optional fitted line.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { formatDate, formatNumber } from '../../lib/formatLocale';

/** The drawing's width until the card has been measured. */
const DEFAULT_WIDTH = 640;
const H = 220;
const PAD = { left: 46, right: 12, top: 12, bottom: 24 };
const PLOT_H = H - PAD.top - PAD.bottom;

/** Draws at the card's own width, so the labels keep their size on a phone instead of shrinking with the drawing. */
function useChartWidth(): [(node: SVGSVGElement | null) => void, number] {
  const [node, setNode] = useState<SVGSVGElement | null>(null);
  const [width, setWidth] = useState(DEFAULT_WIDTH);
  useEffect(() => {
    if (!node || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      const next = Math.round(entry?.contentRect.width ?? 0);
      if (next > 0) setWidth(next);
    });
    observer.observe(node);
    return () => observer.disconnect();
  }, [node]);
  return [setNode, width];
}

/** One colour per series, in order: fill and stroke classes, and the legend swatch. */
const SERIES_COLORS = [
  { mark: 'fill-sky-500 stroke-sky-500', swatch: 'bg-sky-500' },
  { mark: 'fill-rose-500 stroke-rose-500', swatch: 'bg-rose-500' },
  { mark: 'fill-amber-500 stroke-amber-500', swatch: 'bg-amber-500' },
  { mark: 'fill-emerald-500 stroke-emerald-500', swatch: 'bg-emerald-500' },
  { mark: 'fill-violet-500 stroke-violet-500', swatch: 'bg-violet-500' },
] as const;

export interface TimeSeries {
  key: string;
  label: string;
  points: Array<{ night: string; value: number; tip: string }>;
}

export interface ChartMarker { date: string; label: string }

const dayMs = (day: string) => Date.parse(`${day}T12:00:00Z`);
const dayLabel = (day: string) => formatDate(new Date(`${day}T12:00:00`), { day: 'numeric', month: 'short', year: '2-digit' });

/** Round bounds and four ticks between them. */
function niceScale(min: number, max: number, zero: boolean): { lo: number; hi: number; ticks: number[] } {
  let lo = zero ? Math.min(0, min) : min;
  let hi = max;
  if (hi - lo < 1e-9) { lo -= 1; hi += 1; }
  const raw = (hi - lo) / 4;
  const mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].map(m => m * mag).find(s => s >= raw) ?? raw;
  lo = Math.floor(lo / step) * step;
  hi = Math.ceil(hi / step) * step;
  const ticks: number[] = [];
  for (let v = lo; v <= hi + step / 2; v += step) ticks.push(Number(v.toFixed(6)));
  return { lo, hi, ticks };
}

/** What a chart shows, and what to check when it gets worse: under every chart, so a reader knows what to make of it. */
export interface ChartHelp { about: string; check: string }

function Frame({ title, legend, children, empty, help }: { title: string; legend?: React.ReactNode; children: React.ReactNode; empty: boolean; help?: ChartHelp }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <figure className={`rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
      <figcaption className={`mb-2 flex flex-wrap items-center justify-between gap-2 text-xs ${muted}`}>
        <span className="font-semibold uppercase tracking-wide">{title}</span>
        {legend}
      </figcaption>
      {empty ? <p className={`py-10 text-center text-sm ${muted}`}>{t('rigTrends.notEnough')}</p> : children}
      {help && (
        <div className={`mt-3 space-y-1 border-t pt-3 text-xs ${isDark ? 'border-slate-800 text-slate-400' : 'border-slate-100 text-slate-500'}`}>
          <p>{help.about}</p>
          <p className={isDark ? 'text-slate-300' : 'text-slate-700'}><span className="font-medium">{t('rigTrends.ifWorse')}</span> {help.check}</p>
        </div>
      )}
    </figure>
  );
}

function Legend({ items }: { items: Array<{ label: string; swatch: string; dashed?: boolean }> }) {
  return (
    <span className="flex flex-wrap items-center gap-3">
      {items.map(i => (
        <span key={i.label} className="flex items-center gap-1">
          <span className={`inline-block h-0.5 w-4 ${i.dashed ? 'border-t border-dashed border-amber-500 bg-transparent' : i.swatch}`} aria-hidden="true" />
          {i.label}
        </span>
      ))}
    </span>
  );
}

/** Values night after night, one line per series, with the maintenance entries. */
export function TimeChart({ title, series, markers, from, to, unit = '', zero = false, digits = 1, robust = false, help }: {
  title: string;
  series: TimeSeries[];
  markers: ChartMarker[];
  /** The days the axis spans, so every chart of the page lines up. */
  from: string;
  to: string;
  unit?: string;
  zero?: boolean;
  digits?: number;
  /** Cap the scale above the bulk of the values, so one wild night does not flatten the rest; it is drawn at the top
   *  edge as an open circle, its value in the tooltip. */
  robust?: boolean;
  help?: ChartHelp;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const [chartRef, width] = useChartWidth();
  const values = series.flatMap(s => s.points.map(p => p.value));
  const grid = isDark ? 'stroke-slate-700' : 'stroke-slate-200';
  const text = isDark ? 'fill-slate-400' : 'fill-slate-500';
  const legend = (
    <Legend items={[
      ...(series.length > 1 ? series.map((s, i) => ({ label: s.label, swatch: SERIES_COLORS[i % SERIES_COLORS.length].swatch })) : []),
      ...(markers.length ? [{ label: t('rigTrends.maintenance.title'), swatch: '', dashed: true }] : []),
    ]} />
  );
  if (values.length === 0) return <Frame title={title} legend={legend} empty help={help}>{null}</Frame>;

  const sorted = [...values].sort((a, b) => a - b);
  const cap = robust && sorted.length >= 5 ? 2 * sorted[Math.floor(sorted.length * 0.8)]! : Infinity;
  const top = Math.min(sorted.at(-1)!, cap);
  const { lo, hi, ticks } = niceScale(sorted[0]!, top, zero);
  const clipped = (v: number) => v > hi;
  const x0 = dayMs(from);
  const x1 = Math.max(dayMs(to), x0 + 86_400_000);
  const sx = (day: string) => PAD.left + ((dayMs(day) - x0) / (x1 - x0)) * (width - PAD.left - PAD.right);
  const sy = (v: number) => PAD.top + (1 - (Math.min(v, hi) - lo) / (hi - lo)) * PLOT_H;
  const fmt = (v: number) => `${formatNumber(v, { maximumFractionDigits: digits })}${unit}`;

  return (
    <Frame title={title} legend={legend} empty={false} help={help}>
      <svg ref={chartRef} viewBox={`0 0 ${width} ${H}`} className="h-auto w-full" role="img" aria-label={title}>
        {ticks.map(v => (
          <g key={v}>
            <line x1={PAD.left} x2={width - PAD.right} y1={sy(v)} y2={sy(v)} className={grid} strokeWidth={1} />
            <text x={PAD.left - 6} y={sy(v) + 4} textAnchor="end" fontSize={11} className={text}>{fmt(v)}</text>
          </g>
        ))}
        {markers.filter(m => m.date >= from && m.date <= to).map((m, i) => (
          <line key={`${m.date}-${i}`} x1={sx(m.date)} x2={sx(m.date)} y1={PAD.top} y2={H - PAD.bottom} className="stroke-amber-500" strokeDasharray="4 3" strokeWidth={1.5}>
            <title>{`${dayLabel(m.date)} · ${m.label}`}</title>
          </line>
        ))}
        {series.map((s, i) => {
          const color = SERIES_COLORS[i % SERIES_COLORS.length].mark;
          const pts = [...s.points].sort((a, b) => a.night.localeCompare(b.night));
          return (
            <g key={s.key} className={color}>
              {pts.length > 1 && <polyline points={pts.map(p => `${sx(p.night).toFixed(1)},${sy(p.value).toFixed(1)}`).join(' ')} fill="none" strokeWidth={1.25} strokeOpacity={0.6} />}
              {pts.map(p => (
                <circle key={p.night} cx={sx(p.night)} cy={sy(p.value)} r={3.5} strokeWidth={clipped(p.value) ? 1.5 : 0} fillOpacity={clipped(p.value) ? 0 : 1}>
                  <title>{`${dayLabel(p.night)} · ${p.tip}`}</title>
                </circle>
              ))}
            </g>
          );
        })}
        <text x={PAD.left} y={H - 6} fontSize={11} className={text}>{dayLabel(from)}</text>
        <text x={width - PAD.right} y={H - 6} textAnchor="end" fontSize={11} className={text}>{dayLabel(to)}</text>
      </svg>
    </Frame>
  );
}

export interface ScatterGroup {
  key: string;
  label: string;
  points: Array<{ x: number; y: number; tip: string }>;
  fit?: { slope: number; intercept: number } | null;
}

/** One quantity against another, a colour per group, each with its fitted line when it has one. */
export function ScatterChart({ title, xLabel, yLabel, groups, note = null, xDigits = 0, yDigits = 0, help }: {
  title: string;
  xLabel: string;
  yLabel: string;
  groups: ScatterGroup[];
  note?: React.ReactNode;
  xDigits?: number;
  yDigits?: number;
  help?: ChartHelp;
}) {
  const { isDark } = useTheme();
  const [chartRef, width] = useChartWidth();
  const grid = isDark ? 'stroke-slate-700' : 'stroke-slate-200';
  const text = isDark ? 'fill-slate-400' : 'fill-slate-500';
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const shown = groups.filter(g => g.points.length > 0);
  const all = shown.flatMap(g => g.points);
  const legend = shown.length > 1
    ? <Legend items={shown.map((g, i) => ({ label: g.label, swatch: SERIES_COLORS[i % SERIES_COLORS.length].swatch }))} />
    : undefined;
  if (all.length === 0) return <Frame title={title} empty help={help}>{null}</Frame>;
  const xs = niceScale(Math.min(...all.map(p => p.x)), Math.max(...all.map(p => p.x)), false);
  const ys = niceScale(Math.min(...all.map(p => p.y)), Math.max(...all.map(p => p.y)), false);
  const sx = (v: number) => PAD.left + ((v - xs.lo) / (xs.hi - xs.lo)) * (width - PAD.left - PAD.right);
  const sy = (v: number) => PAD.top + (1 - (v - ys.lo) / (ys.hi - ys.lo)) * PLOT_H;
  return (
    <Frame title={title} legend={legend} empty={false} help={help}>
      <svg ref={chartRef} viewBox={`0 0 ${width} ${H}`} className="h-auto w-full" role="img" aria-label={title}>
        <defs>
          <clipPath id={`plot-${title.length}`}><rect x={PAD.left} y={PAD.top} width={(width - PAD.left - PAD.right)} height={PLOT_H} /></clipPath>
        </defs>
        {ys.ticks.map(v => (
          <g key={v}>
            <line x1={PAD.left} x2={width - PAD.right} y1={sy(v)} y2={sy(v)} className={grid} strokeWidth={1} />
            <text x={PAD.left - 6} y={sy(v) + 4} textAnchor="end" fontSize={11} className={text}>{formatNumber(v, { maximumFractionDigits: yDigits })}</text>
          </g>
        ))}
        {xs.ticks.map(v => (
          <text key={v} x={sx(v)} y={H - 6} textAnchor="middle" fontSize={11} className={text}>{formatNumber(v, { maximumFractionDigits: xDigits })}</text>
        ))}
        {shown.map((g, i) => {
          const color = SERIES_COLORS[i % SERIES_COLORS.length].mark;
          // The fitted line spans the group's own temperatures, not the whole axis.
          const gx = g.points.map(p => p.x);
          const a = Math.min(...gx);
          const b = Math.max(...gx);
          return (
            <g key={g.key} className={color}>
              {g.fit && (
                <line
                  x1={sx(a)} y1={sy(g.fit.intercept + g.fit.slope * a)}
                  x2={sx(b)} y2={sy(g.fit.intercept + g.fit.slope * b)}
                  clipPath={`url(#plot-${title.length})`}
                  strokeWidth={1.5} strokeDasharray="6 4"
                />
              )}
              {g.points.map((p, k) => (
                <circle key={k} cx={sx(p.x)} cy={sy(p.y)} r={3.5} fillOpacity={0.75} strokeWidth={0}>
                  <title>{p.tip}</title>
                </circle>
              ))}
            </g>
          );
        })}
      </svg>
      <div className={`mt-1 flex flex-wrap justify-between gap-2 text-xs ${muted}`}>
        <span>{`${yLabel} / ${xLabel}`}</span>
        {note && <span className="font-medium">{note}</span>}
      </div>
    </Frame>
  );
}
