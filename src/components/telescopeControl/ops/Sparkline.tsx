interface Props {
  values: Array<number | null>;
  label: string;
  /** Fixed bounds, for a reading with a natural range such as a percentage. Without them the line fills its own range. */
  min?: number;
  max?: number;
  height?: number;
  className?: string;
}

const WIDTH = 120;

/** A trend line with no axes: how a reading has moved over the time the page has been open. */
export function Sparkline({ values, label, min, max, height = 32, className = '' }: Props) {
  const points = values.map((v, i) => ({ v, i })).filter((p): p is { v: number; i: number } => p.v !== null);
  if (points.length < 2) return <div className={className} style={{ height }} aria-hidden="true" />;

  const lo = min ?? Math.min(...points.map(p => p.v));
  const hi = max ?? Math.max(...points.map(p => p.v));
  // A reading that has not moved draws a flat line in the middle instead of dividing by zero.
  const span = hi - lo || 1;
  const pad = 2;
  const x = (i: number) => pad + (i / Math.max(1, values.length - 1)) * (WIDTH - 2 * pad);
  const y = (v: number) => (hi === lo ? height / 2 : height - pad - ((v - lo) / span) * (height - 2 * pad));
  const line = points.map(p => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ');
  const last = points[points.length - 1];
  const area = `${x(points[0].i).toFixed(1)},${height} ${line} ${x(last.i).toFixed(1)},${height}`;

  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${WIDTH} ${height}`} preserveAspectRatio="none" className={`w-full ${className}`} style={{ height }}>
      <polygon points={area} fill="var(--color-accent-500)" fillOpacity="0.12" />
      <polyline points={line} fill="none" stroke="var(--color-accent-500)" strokeWidth="1.5" strokeLinejoin="round" vectorEffect="non-scaling-stroke" />
      <circle cx={x(last.i)} cy={y(last.v)} r="2" fill="var(--color-accent-500)" />
    </svg>
  );
}
