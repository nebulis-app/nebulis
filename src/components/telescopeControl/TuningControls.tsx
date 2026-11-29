import { useTranslation } from 'react-i18next';
import { Loader2, Square, Wand2 } from 'lucide-react';
import type { AutofocusState } from '../../lib/api/seestarAutofocus';
import { buttonClasses } from './styles';
import { useAutofocusJob } from './useAutofocusJob';

interface Props {
  isDark: boolean;
  /** Telescope profile id. */
  id: string;
  /** Connected and the viewer may control it. */
  usable: boolean;
}

/** Star size against focus position for the samples autofocus took: the V the search follows, with the position it chose marked. */
function FocusCurve({ state, label }: { state: AutofocusState; label: string }) {
  const pts = state.samples.filter((s): s is { position: number; fwhm: number; stars: number } => s.fwhm !== null);
  if (pts.length < 2) return null;
  const W = 240, H = 64, pad = 6;
  const xs = pts.map(p => p.position), ys = pts.map(p => p.fwhm);
  const x0 = Math.min(...xs), x1 = Math.max(...xs, x0 + 1);
  const y1 = Math.max(...ys);
  const px = (x: number) => pad + ((x - x0) / (x1 - x0)) * (W - 2 * pad);
  const py = (y: number) => H - pad - (y / y1) * (H - 2 * pad);
  const ordered = [...pts].sort((a, b) => a.position - b.position);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${W} ${H}`} className="h-16 w-full">
      <polyline points={ordered.map(p => `${px(p.position)},${py(p.fwhm)}`).join(' ')} fill="none" stroke="currentColor" strokeOpacity="0.35" strokeWidth="1.5" />
      {pts.map((p, i) => <circle key={i} cx={px(p.position)} cy={py(p.fwhm)} r="3" fill="var(--color-accent-500)" />)}
      {state.finalPosition !== null && state.finalPosition >= x0 && state.finalPosition <= x1 && (
        <line x1={px(state.finalPosition)} x2={px(state.finalPosition)} y1={pad} y2={H - pad} stroke="#34d399" strokeWidth="1.5" strokeDasharray="3 3" />
      )}
    </svg>
  );
}

/** Finds focus from star size, in a handful of short exposures, and shows what it did. */
export function AutofocusControls({ isDark, id, usable }: Props) {
  const { t } = useTranslation('settings');
  const { state, running, summary, startError, start, cancel } = useAutofocusJob(id);

  return (
    <div className="space-y-2 border-t pt-3 border-slate-700/30">
      <div className="flex flex-wrap items-center gap-2">
        <button type="button" disabled={!usable || running || start.isPending} className={buttonClasses(isDark, 'accent')} onClick={() => start.mutate()}>
          {running || start.isPending ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : <Wand2 className="h-4 w-4" aria-hidden="true" />}
          {t('telescopeControl.autofocus.start')}
        </button>
        {running && (
          <button type="button" disabled={cancel.isPending} className={buttonClasses(isDark, 'danger')} onClick={() => cancel.mutate()}>
            <Square className="h-4 w-4" aria-hidden="true" />
            {t('telescopeControl.autofocus.cancel')}
          </button>
        )}
      </div>
      <p className="text-xs opacity-70">{t('telescopeControl.autofocus.hint')}</p>
      {startError && <p role="alert" className="text-xs text-red-500">{startError}</p>}
      {summary && <p role="status" className={`text-sm ${state?.phase === 'failed' ? 'text-red-500' : ''}`}>{summary}</p>}
      {state && state.samples.length >= 2 && <FocusCurve state={state} label={t('telescopeControl.autofocus.curve')} />}
    </div>
  );
}
