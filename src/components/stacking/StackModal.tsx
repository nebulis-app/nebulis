import { useCallback, useState } from 'react';
import { Checkbox } from '../ui/Checkbox';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { SquareStack, Info, Loader2, X } from 'lucide-react';
import { useNightsFrameAnalysis } from '../../hooks/useNightsFrameAnalysis';
import { useStackableNights } from '../../hooks/useStackableNights';
import { stacksKey } from '../../hooks/useStacks';
import { useTheme } from '../../hooks/useTheme';
import { getStackPlan, MIN_STACK_FRAMES, startStacks, type PlannedStack, type StackRejection, type StackRun } from '../../lib/api/stacks';
import { formatDuration } from '../../lib/captureMetrics';
import { exposuresLabel, stackLabel } from '../../lib/stackLabels';
import { formatBytes } from '../../lib/utils';
import { segment, segmentGroup } from '../filters/selection';
import { Modal } from '../ui/Modal';
import { Tip } from '../ui/Tip';
import { CalibrationLine } from './CalibrationLine';
import { MeasureRow } from './MeasureRow';
import { NightPicker } from './NightPicker';

const REJECTIONS: StackRejection[] = ['auto', 'strict', 'none'];

/**
 * Combines an object's kept frames into one picture per filter, telescope and mosaic panel, and per gain unless
 * "Combine gains" is on. The plan comes first, so what goes in and what calibration was found is visible before
 * anything runs. Admins only.
 */
export function StackModal({ objectId, objectName, initialNights, initialStackId, initialCombineGains, onClose }: {
  objectId: string;
  objectName: string;
  /** Start with only these nights ticked; every night otherwise. */
  initialNights?: string[];
  /** Start with only this stack ticked (Stack again); every stack otherwise. */
  initialStackId?: string;
  /** Start with gains combined (Stack again); off otherwise. */
  initialCombineGains?: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const queryClient = useQueryClient();
  const nights = useStackableNights(objectId, initialNights);
  const { dates } = nights;
  // What the person changed. Everything else keeps its starting state, also when another night brings a new stack.
  const [ticks, setTicks] = useState<Record<string, boolean>>({});
  const [rejection, setRejection] = useState<StackRejection>('auto');
  const [combineGains, setCombineGains] = useState(initialCombineGains ?? false);

  const { data: plan, isFetching, error: planError } = useQuery({
    queryKey: ['stack-plan', objectId, dates.join(','), combineGains],
    queryFn: () => getStackPlan(objectId, dates, combineGains),
    enabled: dates.length > 0,
    placeholderData: prev => prev,
    // Rebuilt on open: a frame kept or rejected since must count.
    staleTime: 0,
  });
  const refreshPlan = useCallback(() => void queryClient.invalidateQueries({ queryKey: ['stack-plan', objectId] }), [queryClient, objectId]);
  const quality = useNightsFrameAnalysis(objectId, dates, refreshPlan);

  const stacks = dates.length > 0 ? plan?.stacks ?? [] : [];
  const possible = (s: PlannedStack) => s.totalFrames >= MIN_STACK_FRAMES;
  // With one gain there is nothing to combine. A ticked box stays live, so it can always be unticked.
  const nothingToCombine = !combineGains && new Set(stacks.flatMap(s => s.gains)).size < 2;
  const ticked = stacks.filter(s => possible(s) && (ticks[s.id] ?? (initialStackId === undefined || s.id === initialStackId)));
  // They run one after another, so the largest is what has to fit.
  const bytesNeeded = Math.max(0, ...ticked.map(s => s.bytesNeeded));
  const tooFull = plan?.bytesFree != null && bytesNeeded > plan.bytesFree;

  const start = useMutation({
    mutationFn: () => startStacks(objectId, dates, ticked.map(s => s.id), rejection, combineGains),
    onSuccess: started => {
      const ids = new Set(started.map(r => r.id));
      queryClient.setQueryData<StackRun[]>(stacksKey(objectId), (old = []) => [...started, ...old.filter(r => !ids.has(r.id))]);
      void queryClient.invalidateQueries({ queryKey: stacksKey(objectId) });
      onClose();
    },
  });

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-800';
  const bad = isDark ? 'text-red-400' : 'text-red-700';
  const title = t('stacking.title', { object: objectName });

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={title}
      className={`relative flex max-h-[90dvh] w-full max-w-2xl flex-col rounded-3xl shadow-2xl ${isDark ? 'border border-slate-800 bg-slate-900' : 'bg-white'}`}
    >
      <div className={`flex items-center justify-between gap-3 border-b px-5 py-4 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <div className="flex min-w-0 items-center gap-2">
          <SquareStack className="h-4 w-4 shrink-0 text-slate-400" aria-hidden="true" />
          <h2 className={`truncate font-display text-base font-semibold ${strong}`}>{title}</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          aria-label={t('stackingExport.close')}
          className={`rounded-lg p-1.5 transition ${isDark ? 'text-slate-400 hover:bg-slate-800' : 'text-slate-500 hover:bg-slate-100'}`}
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4">
        <p className={`text-xs ${muted}`}>{t('stacking.intro')}</p>
        <NightPicker nights={nights} />
        {dates.length > 0 && <MeasureRow quality={quality} />}
        {dates.length > 0 && (
          <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
            <Tip text={t('stacking.combineGainsHelp')} focusable className="inline-flex cursor-help items-center gap-1">
              <span className={`text-xs font-medium ${nothingToCombine ? muted : strong}`}>{t('stacking.combineGains')}</span>
              <Info className="h-3 w-3 opacity-50" aria-hidden="true" />
            </Tip>
            <Checkbox checked={combineGains} onChange={setCombineGains} disabled={nothingToCombine} ariaLabel={t('stacking.combineGains')} className="!min-h-0" />
          </div>
        )}

        {planError && <p role="alert" className={`text-xs ${bad}`}>{planError instanceof Error ? planError.message : t('stacking.planFailed')}</p>}
        {!plan && !planError && dates.length > 0 && (
          <div className={`flex items-center gap-2 py-8 text-xs ${muted}`}>
            <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> {t('stackingExport.matching')}
          </div>
        )}
        {plan && dates.length > 0 && stacks.length === 0 && <p className={`text-xs ${muted}`}>{t('stacking.nothing')}</p>}

        {stacks.length > 0 && (
          <ul className={`space-y-2 transition-opacity ${isFetching ? 'opacity-60' : ''}`}>
            {stacks.map(s => (
              <li key={s.id}>
                <StackRow
                  stack={s}
                  possible={possible(s)}
                  on={ticked.includes(s)}
                  onChange={on => setTicks(prev => ({ ...prev, [s.id]: on }))}
                />
              </li>
            ))}
          </ul>
        )}

        {stacks.some(possible) && (
          <div className="space-y-1.5">
            <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
              <Tip text={t('stacking.rejectionHelp')} focusable className="inline-flex cursor-help items-center gap-1">
                <span className={`text-xs font-medium ${strong}`}>{t('stacking.rejection')}</span>
                <Info className="h-3 w-3 opacity-50" aria-hidden="true" />
              </Tip>
              <div className={segmentGroup(isDark)} role="group" aria-label={t('stacking.rejection')}>
                {REJECTIONS.map(r => (
                  <button key={r} type="button" className={segment(isDark, rejection === r)} aria-pressed={rejection === r} onClick={() => setRejection(r)}>
                    {t(`stacking.rejections.${r}`)}
                  </button>
                ))}
              </div>
            </div>
            <p className={`text-[0.6875rem] ${muted}`}>{t('stacking.rejectionHint')}</p>
          </div>
        )}
      </div>

      <div className={`flex flex-wrap items-center gap-3 border-t px-5 py-3 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <span role="status" className={`min-w-0 flex-1 text-xs ${start.isError || tooFull ? bad : muted}`}>
          {start.isError ? (start.error instanceof Error ? start.error.message : t('stacking.startFailed'))
            : tooFull ? t('stacking.tooFull', { size: formatBytes(bytesNeeded), free: formatBytes(plan?.bytesFree ?? 0) })
              : ticked.length > 0 ? t('stacking.space', { size: formatBytes(bytesNeeded) }) : null}
        </span>
        <button
          type="button"
          disabled={ticked.length === 0 || tooFull || isFetching || quality.measuring || start.isPending}
          onClick={() => start.mutate()}
          className="inline-flex items-center gap-1.5 rounded-xl bg-action px-3.5 py-2 text-xs font-semibold text-action-ink transition hover:bg-action-hover disabled:opacity-50"
        >
          {start.isPending ? <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" /> : <SquareStack className="h-3.5 w-3.5" aria-hidden="true" />}
          {t('stacking.stack')}
        </button>
      </div>
    </Modal>
  );
}

function StackRow({ stack: s, possible, on, onChange }: { stack: PlannedStack; possible: boolean; on: boolean; onChange: (on: boolean) => void }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const gains = s.gains.filter((g): g is number => g !== null);
  const gainText = gains.length > 1
    ? t('stackingExport.gains', { value: gains.join(' + ') })
    : s.gain !== null ? t('stackingExport.gain', { value: s.gain }) : null;
  const settings = [exposuresLabel(s.exposures), gainText].filter(Boolean).join(', ');
  return (
    <Checkbox
      checked={on}
      disabled={!possible}
      onChange={onChange}
      className={`!min-h-0 !items-start !gap-3 rounded-xl border p-3 !text-xs ${
        isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50/60'
      }`}
    >
      <span className="min-w-0 flex-1 space-y-1">
        <span className="flex flex-wrap items-baseline gap-x-2">
          <span className={`min-w-0 break-words text-sm font-semibold ${isDark ? 'text-slate-100' : 'text-slate-800'}`}>{stackLabel(s, t)}</span>
          <span className={muted}>{settings}</span>
        </span>
        <span className={`block tabular-nums ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>
          {t('stacking.frames', { used: s.totalFrames, total: s.shotFrames, time: formatDuration(s.exposureSec) })}
        </span>
        {possible
          ? <CalibrationLine calibration={s.calibration} />
          : <span className={`block ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>{t('stacking.tooFew', { min: MIN_STACK_FRAMES })}</span>}
      </span>
    </Checkbox>
  );
}
