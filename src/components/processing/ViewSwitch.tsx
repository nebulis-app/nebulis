import { useTranslation } from 'react-i18next';
import { Tip } from '../ui/Tip';
import { Minus, Plus } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { segment, segmentGroup } from '../filters/selection';
import type { View } from './Canvas';
import type { Zoomer } from './useZoom';

const STEP = 1.5;

/** Before and after or the result alone, and how large it shows. */
export function ViewSwitch({ view, onView, zoomer, disabled }: { view: View; onView: (view: View) => void; zoomer: Zoomer; disabled: boolean }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { zoom, actual } = zoomer;
  const fitted = view === 'fit' && zoom.scale === 1;
  const full = view === 'fit' && !fitted && Math.abs(zoom.scale - actual) < 0.01;
  const segments = [
    { id: 'compare', on: view === 'compare', choose: () => onView('compare') },
    { id: 'fit', on: fitted, choose: () => { onView('fit'); zoomer.fit(); } },
    { id: 'full', on: full, choose: () => { onView('fit'); zoomer.full(); } },
  ];
  const step = (label: string, Icon: typeof Plus, factor: number, off: boolean) => (
    <Tip text={label} describe={false} className="inline-flex">
      <button type="button" aria-label={label} disabled={disabled || off} onClick={() => zoomer.by(factor)} className={`${segment(isDark, false)} !px-2`}>
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </Tip>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div role="group" aria-label={t('edit.view')} className={segmentGroup(isDark)}>
        {segments.map(({ id, on, choose }) => (
          <button key={id} type="button" aria-pressed={on} disabled={disabled} onClick={choose} className={segment(isDark, on)}>
            {t(`edit.view_${id}`)}
          </button>
        ))}
      </div>
      <div role="group" aria-label={t('edit.zoom')} className={segmentGroup(isDark)}>
        {step(t('edit.zoomOut'), Minus, 1 / STEP, zoom.scale <= 1)}
        <output className={`w-12 text-center text-xs tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{zoomer.percent}%</output>
        {step(t('edit.zoomIn'), Plus, STEP, false)}
      </div>
    </div>
  );
}
