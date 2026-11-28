import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { cancelAutofocus, getAutofocus, startAutofocus, type AutofocusState } from '../../lib/api/seestarAutofocus';

/**
 * The telescope's autofocus as the page sees it: start, stop, and one sentence for how it went. Shared by the Focus tool and the planet
 * controls, so the two word a result the same way and read the same job.
 */
export function useAutofocusJob(id: string) {
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const key = ['seestar-autofocus', id];
  const [startError, setStartError] = useState<string | null>(null);
  const job = useQuery({ queryKey: key, queryFn: () => getAutofocus(id), refetchInterval: q => (q.state.data?.running ? 1500 : false) });
  const state: AutofocusState | null = job.data ?? null;
  const start = useMutation({
    mutationFn: () => startAutofocus(id),
    onMutate: () => setStartError(null),
    onSuccess: next => queryClient.setQueryData(key, next),
    onError: err => setStartError(err instanceof Error ? err.message : String(err)),
  });
  const cancel = useMutation({ mutationFn: () => cancelAutofocus(id), onSuccess: next => queryClient.setQueryData(key, next) });
  const running = state?.running ?? false;

  const summary = (() => {
    if (!state || state.phase === 'idle') return null;
    if (running) return t('telescopeControl.autofocus.running', { count: state.samples.length });
    if (state.phase === 'cancelled') return t('telescopeControl.autofocus.cancelled');
    if (state.phase === 'failed') {
      return state.message === 'no-stars' || state.message === 'no-minimum' ? t(`telescopeControl.capture.step.autofocus.${state.message}`) : (state.message ?? '');
    }
    const f = (v: number | null) => (v === null ? '-' : v.toFixed(1));
    // The telescope's own autofocus reports no star-size samples, only where it started and ended.
    if (state.samples.length === 0 && state.outcome === 'focused' && state.finalPosition !== null) {
      return t('telescopeControl.autofocus.nativeDone', {
        from: state.startPosition ?? '-', to: state.finalPosition, seconds: Math.round(state.durationS ?? 0),
      });
    }
    return state.outcome === 'focused'
      ? t('telescopeControl.capture.step.autofocus.focused', { before: f(state.fwhmBefore), after: f(state.fwhmAfter), from: state.startPosition, to: state.finalPosition, seconds: Math.round(state.durationS ?? 0) })
      : t('telescopeControl.capture.step.autofocus.unchanged', { position: state.finalPosition });
  })();

  return { state, running, summary, startError, start, cancel };
}
