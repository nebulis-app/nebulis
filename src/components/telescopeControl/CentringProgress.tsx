import { Check, Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { CenteringState } from '../../lib/api/seestarControl';

type StepId = 'slew' | 'expose' | 'solve' | 'adjust' | 'done';

const CENTER_STEPS: StepId[] = ['slew', 'expose', 'solve', 'adjust', 'done'];
const MEASURE_STEPS: StepId[] = ['expose', 'solve', 'done'];
/** The scope does its own exposing, so it has no separate picture step. */
const NATIVE_STEPS: StepId[] = ['slew', 'solve', 'adjust', 'done'];

/** An offset as the page says it: arcseconds under two arcminutes, arcminutes above. */
function formatOffset(arcsec: number): string {
  return arcsec < 120 ? `${Math.round(arcsec)}″` : `${(arcsec / 60).toFixed(1)}′`;
}

/** Which step the job is on, or null once it has stopped without finishing (failed, canceled). */
function currentStep(state: CenteringState): StepId | null {
  switch (state.phase) {
    case 'slewing': return state.steps.length === 0 && (state.corrections ?? 0) === 0 ? 'slew' : 'adjust';
    case 'exposing': return 'expose';
    case 'solving': return 'solve';
    case 'done': return 'done';
    default: return null;
  }
}

interface Props {
  isDark: boolean;
  centering: CenteringState;
}

/** Where a go to and center job is: slewing, taking a picture, solving it, adjusting the aim, centered. Shown above the picture while it works. */
export function CenteringProgress({ isDark, centering }: Props) {
  const { t } = useTranslation('settings');
  const native = centering.native === true;
  const order = native ? NATIVE_STEPS : centering.mode === 'measure' ? MEASURE_STEPS : CENTER_STEPS;
  const current = currentStep(centering);
  const currentIndex = current === null ? -1 : order.indexOf(current);
  const last = centering.steps[centering.steps.length - 1];
  const offset = last ? formatOffset(last.error.totalArcsec) : null;
  const p = 'telescopeControl.liveStack.progress';

  const line = (() => {
    switch (centering.phase) {
      case 'slewing':
        if (native) return currentStep(centering) === 'adjust' ? t(`${p}.adjustingNative`, { n: centering.corrections ?? 1 }) : t(`${p}.slewing`);
        return offset
          ? t(`${p}.adjusting`, { offset, round: Math.min(centering.round + 1, centering.maxRounds), max: centering.maxRounds })
          : t(`${p}.slewing`);
      case 'exposing': return t(`${p}.exposing`, { round: centering.round, max: centering.maxRounds });
      case 'solving': return native ? t(`${p}.solvingNative`) : t(`${p}.solving`, { round: centering.round });
      case 'done':
        if (centering.mode === 'measure') return offset ? t(`${p}.measured`, { offset }) : null;
        if (native) return t(`${p}.centeredNative`);
        return centering.centred ? t(`${p}.centered`, { offset: offset ?? '' }) : t(`${p}.offTarget`, { offset: offset ?? '', max: centering.maxRounds });
      case 'failed': return t(`${p}.failed`, { message: centering.message ?? '' });
      case 'cancelled': return t(`${p}.canceled`);
      default: return null;
    }
  })();
  if (centering.phase === 'idle') return null;

  const failed = centering.phase === 'failed' || centering.phase === 'cancelled';
  return (
    <div className={`rounded-xl border px-3 py-2.5 ${isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white'}`}>
      <ol aria-label={t(`${p}.label`)} className="flex flex-wrap items-center gap-x-1 gap-y-1.5 text-xs">
        {order.map((step, index) => {
          const complete = !failed && index < currentIndex || (current === 'done' && step === 'done');
          const active = index === currentIndex && current !== 'done';
          const tone = active ? 'text-accent-500 font-semibold' : complete ? 'opacity-90' : 'opacity-45';
          return (
            <li key={step} aria-current={active ? 'step' : undefined} className={`flex items-center gap-1 ${tone}`}>
              {index > 0 && <span aria-hidden="true" className="mx-1 opacity-50">{'→'}</span>}
              {active ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : complete ? <Check className="h-3.5 w-3.5" aria-hidden="true" /> : null}
              {t(`${p}.step.${step}`)}
            </li>
          );
        })}
      </ol>
      {line && <p role="status" className={`mt-1.5 text-sm ${failed ? 'text-red-500' : ''}`}>{line}</p>}
    </div>
  );
}
