import { useTranslation } from 'react-i18next';
import type { StoryNight } from '../../lib/objectStory';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { dayNumber, moonPhases, nightsAxis } from '../../lib/nightsAxis';

const LABEL_MM = 3.1;
const BAR_MM = 2;

/**
 * Nights on a line of time: each bar is one night, as tall as the time gathered in it. One row to an object, all on the
 * same dates and the same scale, with the new and full Moons along the top. Drawn in millimeters, so its text is the
 * same size on every paper. The rows are blocks of their own, so a long chart runs over to the next page between them.
 */
export function NightsChart({ rows, moon, widthMm = 180, rowMm = 26 }: {
  rows: { name: string | null; nights: Pick<StoryNight, 'date' | 'exposureSec'>[] }[]; moon: boolean; widthMm?: number; rowMm?: number;
}) {
  const { t } = useTranslation('observations');
  const axis = nightsAxis(rows.flatMap(r => r.nights.map(n => n.date)));
  if (!axis) return null;
  const longest = Math.max(1, ...rows.flatMap(r => r.nights.map(n => n.exposureSec)));
  const from = axis.from;
  const x = (day: number) => ((day - from) / (axis.to - from)) * widthMm;
  const phases = moon ? moonPhases(axis) : [];
  const quiet = 'var(--paper-quiet)';
  const names = axis.marks.map((m, i) => {
    const date = new Date(m.year, m.month, 1);
    const wide = (axis.marks[i + 1]?.day ?? axis.to) - m.day;
    const style = (wide / (axis.to - from)) * widthMm > 24 ? 'long' : 'short';
    return axis.by === 'year' ? String(m.year) : formatDate(date, m.month === 0 && i > 0 ? { month: style, year: 'numeric' } : { month: style });
  });
  const svg = (height: number) => ({ viewBox: `0 0 ${widthMm} ${height}`, className: 'block w-full overflow-visible', 'aria-hidden': true as const });

  return (
    <div data-nights-chart role="img" aria-label={t('objectStory.chart.label')}>
      {phases.length > 0 && (
        <div data-keep="next">
          <svg {...svg(9)}>
            {phases.map(p => (
              <g key={p.day}>
                <circle cx={x(p.day)} cy={3} r={1.7} fill={p.full ? 'var(--paper-moon)' : 'var(--paper-moon-dark)'} stroke={quiet} strokeWidth={0.2} />
                {p.full && <text x={x(p.day)} y={8} textAnchor="middle" fontSize={LABEL_MM * 0.85} fill={quiet}>{t('objectStory.chart.full')}</text>}
              </g>
            ))}
          </svg>
        </div>
      )}
      {rows.map((row, r) => {
        const total = row.nights.reduce((s, n) => s + n.exposureSec, 0);
        const top = row.nights.reduce<(typeof row.nights)[number] | null>((a, n) => (n.exposureSec > (a?.exposureSec ?? 0) ? n : a), null);
        return (
          <div key={row.name ?? r} data-keep className="break-inside-avoid pt-[3mm]">
            {row.name && (
              <p className="mb-[1mm] leading-tight">
                {row.name}
                <span className="text-[9pt] text-[var(--paper-quiet)]">
                  {' '}{[total ? formatDuration(total) : null, t('objectStory.chart.nights', { count: row.nights.length, n: formatNumber(row.nights.length) })].filter(Boolean).join(', ')}
                </span>
              </p>
            )}
            <svg {...svg(rowMm)}>
              {axis.marks.map(m => <line key={m.day} x1={x(m.day)} x2={x(m.day)} y1={0} y2={rowMm} stroke="var(--paper-rule)" strokeWidth={0.15} />)}
              <line x1={0} x2={widthMm} y1={rowMm} y2={rowMm} stroke={quiet} strokeWidth={0.25} />
              {row.nights.filter(n => n.exposureSec > 0).map(n => {
                const height = Math.max(0.5, (n.exposureSec / longest) * (rowMm - 5));
                const at = x(dayNumber(n.date));
                return (
                  <g key={n.date}>
                    <rect x={at - BAR_MM / 2} y={rowMm - height} width={BAR_MM} height={height} rx={0.4} fill="var(--paper-ink)" />
                    {n === top && (
                      <text x={Math.min(Math.max(at, 8), widthMm - 8)} y={rowMm - height - 1.2} textAnchor="middle" fontSize={LABEL_MM * 0.9} fill={quiet}>{formatDuration(n.exposureSec)}</text>
                    )}
                  </g>
                );
              })}
            </svg>
          </div>
        );
      })}
      <div data-keep>
        <svg {...svg(6)}>
          {axis.marks.map((m, i) => <text key={m.day} x={x(m.day)} y={4.5} fontSize={LABEL_MM} fill={quiet}>{names[i]}</text>)}
        </svg>
      </div>
    </div>
  );
}
