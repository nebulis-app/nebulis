/**
 * What the telescope is doing, drawn over its picture so the picture is never a black box with a spinner: the step with its numbers
 * (how far a slew has to go, where the focuser is, the stars a solve matched), the clock to the next stacked frame, and the steps of a
 * start in order. The numbers all come from the telescope's own report (`telemetry`) and the run state; nothing here sends a command.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, Loader2 } from 'lucide-react';
import type { ScopeTelemetry } from '../../lib/api/seestarScope';
import type { PanelStage } from '../../lib/scopeStage';
import { PICTURE_GLASS } from './pictureGlass';
import { RUN_STEPS, focuserFraction, nextFrame, separationDeg, slewProgress, type RunStep } from '../../lib/stageProgress';

/** The time, refreshed twice a second while `active`, so a clock over the picture moves without anything else changing. */
function useTicker(active: boolean): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!active) return;
    const timer = setInterval(() => setNow(Date.now()), 500);
    return () => clearInterval(timer);
  }, [active]);
  return now;
}

interface BannerProps {
  stage: PanelStage;
  /** The target's name, for the step's title. */
  target: string | null;
  telemetry: ScopeTelemetry | null;
  /** Where the telescope is going, J2000 hours and degrees, when this page sent it there. */
  destination: { ra: number; dec: number } | null;
  /** The focus guard is refocusing, and how much softer the stars got (percent). */
  refocus: { percent: number | null } | null;
}

/** The step in a glass card above the picture's foot: a title, a line of numbers and, where there is one, a bar. */
export function StageBanner({ stage, target, telemetry, destination, refocus }: BannerProps) {
  const { t } = useTranslation('settings');
  const b = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.liveStack.banner.${key}`, values);

  const pointing = telemetry?.pointing;
  const distance = stage === 'slewing' && destination && pointing?.raHours != null && pointing.decDeg != null
    ? separationDeg(pointing.raHours, pointing.decDeg, destination.ra, destination.dec)
    : null;
  // The longest distance seen during this slew is where it started from, for the bar.
  const [seen, setSeen] = useState<{ stage: PanelStage; start: number }>({ stage, start: 0 });
  if (seen.stage !== stage) setSeen({ stage, start: distance ?? 0 });
  else if (distance !== null && distance > seen.start) setSeen({ stage, start: distance });
  const slew = distance === null ? null : slewProgress(seen.start, distance);

  const focuser = telemetry?.focusers.main;
  const focus = stage === 'focusing' ? focuserFraction(focuser?.position, focuser?.max) : null;
  // The scope keeps its last solve until the next one, so one counts as this step's only if it was first seen in the last minute and a half.
  const now = useTicker(stage === 'solving');
  const solve = telemetry?.solve;
  const freshSolve = solve?.at != null && now - Date.parse(solve.at) < 90_000 && solve.stars != null;

  let title: string;
  let line: string | null = null;
  let bar: number | null = null;
  switch (stage) {
    case 'slewing':
      title = b('slewing', { target: target ?? t('telescopeControl.slewing.theTarget') });
      line = distance === null ? null : b('toGo', { degrees: distance < 10 ? distance.toFixed(1) : Math.round(distance) });
      bar = slew;
      break;
    case 'solving':
      title = b('solving');
      line = freshSolve && solve?.stars != null ? b('solved', { stars: solve.stars }) : null;
      break;
    case 'focusing':
      title = refocus && refocus.percent !== null ? b('refocus', { percent: Math.round(refocus.percent) }) : b('focusing');
      line = focus === null ? null : b('focuserAt', { position: focuser?.position ?? 0, max: focuser?.max ?? 0 });
      bar = focus;
      break;
    case 'darks':
      title = b('darks');
      break;
    default:
      title = b('arm');
  }

  return (
    <div role="status" className={`rounded-xl ${PICTURE_GLASS} px-3 py-2 text-white`}>
      <div className="flex items-center gap-2">
        <Loader2 className="h-4 w-4 shrink-0 animate-spin opacity-80" aria-hidden="true" />
        <p className="min-w-0 flex-1 truncate font-display text-sm font-semibold">{title}</p>
        {line && <p className="shrink-0 text-xs tabular-nums opacity-80">{line}</p>}
      </div>
      {bar !== null && (
        <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/20" aria-hidden="true">
          <div className="h-full rounded-full bg-accent-400 transition-[width] duration-500" style={{ width: `${Math.round(bar * 100)}%` }} />
        </div>
      )}
    </div>
  );
}

/**
 * While stacking: the frame count, a bar that fills over one exposure, how long until the next frame, and a short note when one was
 * dropped. The count is the telescope's, read every few seconds, so the bar starts over each time it grows.
 */
/** `countdownOnly` drops the frame number, for a place that already shows the count. */
export function FrameChip({ stacked, dropped, exposureS, countdownOnly = false }: { stacked: number | null; dropped: number | null; exposureS: number | null; countdownOnly?: boolean }) {
  const { t } = useTranslation('settings');
  const now = useTicker(stacked !== null);
  const [lastMs, setLastMs] = useState<number | null>(null);
  const [seenCount, setSeenCount] = useState<number | null>(null);
  const [seenDropped, setSeenDropped] = useState<number | null>(dropped);
  const [droppedAt, setDroppedAt] = useState<number | null>(null);
  if (stacked !== seenCount) { setSeenCount(stacked); setLastMs(stacked === null ? null : now); }
  if (dropped !== seenDropped) {
    setSeenDropped(dropped);
    if (dropped !== null && seenDropped !== null && dropped > seenDropped) setDroppedAt(now);
  }
  if (stacked === null) return null;
  const next = nextFrame(now, lastMs, exposureS);
  const showDropped = droppedAt !== null && now - droppedAt < 5000;
  const frameLabel = t('telescopeControl.liveStack.banner.frame', { count: stacked });
  const nextLabel = next ? t('telescopeControl.liveStack.banner.next', { seconds: next.seconds }) : null;
  const R = 7;
  const C = 2 * Math.PI * R;
  return (
    <div className={`pointer-events-auto flex w-fit items-center gap-1.5 rounded-full ${PICTURE_GLASS} py-1 pl-2 pr-2.5 text-xs font-semibold text-white tabular-nums`} title={nextLabel ?? undefined}>
      <svg viewBox="0 0 20 20" className="h-4 w-4 -rotate-90" aria-hidden="true">
        <circle cx="10" cy="10" r={R} fill="none" strokeWidth="2.5" className="stroke-white/20" />
        {next && <circle cx="10" cy="10" r={R} fill="none" strokeWidth="2.5" strokeLinecap="round" className={showDropped ? 'stroke-amber-300' : 'stroke-emerald-400'} strokeDasharray={C} strokeDashoffset={C * (1 - next.progress)} />}
      </svg>
      {!countdownOnly && <span className="font-display">{frameLabel}</span>}
      {showDropped && <span className="text-amber-300">{t('telescopeControl.liveStack.banner.dropped')}</span>}
      {nextLabel && <span className={countdownOnly ? 'opacity-80' : 'sr-only'}>{nextLabel}</span>}
      {countdownOnly && <span className="sr-only">{frameLabel}</span>}
    </div>
  );
}

/** The steps of a start in order, the one in progress lit and the ones before it checked. */
export function RunSteps({ current }: { current: RunStep }) {
  const { t } = useTranslation('settings');
  const at = RUN_STEPS.indexOf(current);
  return (
    <ol className={`flex items-center justify-between gap-1 rounded-xl ${PICTURE_GLASS} px-2.5 py-1.5 text-[0.6875rem] text-white`} aria-label={t('telescopeControl.liveStack.banner.stepsLabel')}>
      {RUN_STEPS.map((step, i) => (
        <li key={step} aria-current={i === at ? 'step' : undefined} className={`flex items-center gap-1 ${i < at ? 'opacity-70' : i === at ? 'font-semibold' : 'opacity-40'}`}>
          {i < at ? <Check className="h-3 w-3 text-emerald-400" aria-hidden="true" /> : <span className={`h-1.5 w-1.5 rounded-full ${i === at ? 'animate-pulse bg-accent-400' : 'bg-white/60'}`} aria-hidden="true" />}
          {t(`telescopeControl.liveStack.banner.steps.${step}`)}
        </li>
      ))}
    </ol>
  );
}
