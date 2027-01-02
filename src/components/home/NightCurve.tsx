/** One value through the night as a filled line that takes whatever height its card has left, with the time at each end. */
export function NightCurve({ values, max, start, end, label }: {
  values: number[];
  /** The value at the top edge; the bottom is 0. */
  max: number;
  start: string;
  end: string;
  /** What the line is, between the two times. */
  label?: string;
}) {
  if (values.length < 2) return null;
  const w = 300;
  const h = 54;
  const line = values
    .map((v, i) => `${(i / (values.length - 1)) * w},${h - (Math.max(0, Math.min(max, v)) / max) * (h - 4) - 2}`)
    .join(' ');
  return (
    <div className="flex min-h-9 flex-1 flex-col">
      <svg viewBox={`0 0 ${w} ${h}`} preserveAspectRatio="none" className="h-0 min-h-0 w-full flex-1 text-teal-400" aria-hidden="true">
        <polygon points={`0,${h} ${line} ${w},${h}`} fill="currentColor" opacity="0.1" />
        <polyline points={line} fill="none" stroke="currentColor" strokeWidth="1.6" vectorEffect="non-scaling-stroke" strokeLinecap="round" strokeLinejoin="round" />
      </svg>
      <div className="mt-0.5 flex justify-between gap-2 text-[0.625rem] tabular-nums text-slate-500">
        <span className="shrink-0">{start}</span>
        {label && <span className="truncate">{label}</span>}
        <span className="shrink-0">{end}</span>
      </div>
    </div>
  );
}
