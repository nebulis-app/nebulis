import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BINS, histogramOfBlob, type Histogram } from '../../lib/histogram';

const COLORS = ['text-red-400', 'text-emerald-400', 'text-sky-400'];

/** The spread of the picture on screen. The vertical scale is a square root, so the faint tail can be seen. */
export function HistogramPanel({ blob }: { blob: Blob | null }) {
  const { t } = useTranslation('projects');
  const [histogram, setHistogram] = useState<Histogram | null>(null);
  useEffect(() => {
    if (!blob) return;
    let current = true;
    void histogramOfBlob(blob).then(h => { if (current) setHistogram(h); }).catch(() => {});
    return () => { current = false; };
  }, [blob]);

  const top = Math.sqrt(Math.max(1, ...(histogram?.channels.flatMap(c => c.slice(1, -1)) ?? [])));
  const path = (values: number[]) => `M0,100 ${values.map((v, i) => `L${i},${(100 - Math.min(1, Math.sqrt(v) / top) * 96).toFixed(1)}`).join(' ')} L${BINS - 1},100 Z`;
  return (
    <figure className="shrink-0 space-y-1">
      <div className="on-dark rounded-xl bg-slate-950 p-1.5">
        <svg viewBox={`0 0 ${BINS - 1} 100`} preserveAspectRatio="none" role="img" aria-label={t('edit.histogram')} className="block h-20 w-full">
          {[0.25, 0.5, 0.75].map(x => <line key={x} x1={x * BINS} x2={x * BINS} y1="0" y2="100" stroke="currentColor" className="text-slate-700" vectorEffect="non-scaling-stroke" />)}
          {histogram?.channels.map((values, c) => <path key={COLORS[c]} d={path(values)} fill="currentColor" fillOpacity="0.25" stroke="currentColor" strokeWidth="1" vectorEffect="non-scaling-stroke" className={COLORS[c]} />)}
        </svg>
      </div>
      <figcaption className="flex justify-between text-[11px] text-slate-500">
        <span>{t('edit.histogram')}</span>
        {histogram && <span className="tabular-nums">{t('edit.clipped', { percent: (histogram.clipped * 100).toFixed(1) })}</span>}
      </figcaption>
    </figure>
  );
}
