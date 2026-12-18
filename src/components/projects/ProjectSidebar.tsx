import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ArrowRight, CalendarDays, Frame, Info } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { usePlannerTelescope } from '../../hooks/usePlannerTelescope';
import { useIntegrationProgressByLibraryId } from '../../hooks/useIntegrationProgress';
import { nightsNeeded } from '../../lib/nightsNeeded';
import { computeBestImagingWindow } from '../../lib/bestImagingWindow';
import { windowPrefsOf } from '../../lib/imagingWindow';
import { formatDistanceLy } from '../../lib/observationDisplay';
import { formatDuration } from '../../lib/captureMetrics';
import { FRAMING_MOSAIC_ENABLED } from '../../lib/framingMosaic';
import type { ObservingSite } from '../../lib/api/sites';
import type { ProjectDetail } from '../../lib/api/projects';
import { BestImagingChart } from '../ui/BestImagingChart';
import { SessionPanel } from '../ui/Panel';
import { FilterRecommendationPanel } from '../ui/FilterRecommendationPanel';
import type { FilterRecommendation } from '../../lib/filterRecommendations';
import { Button } from '../ui/Button';
import { FramingModal } from '../catalogs/FramingModal';

/** The shell the goals card uses, so the cards above the fold share one edge, padding and radius. */
const compactCardClass = (isDark: boolean) =>
  `rounded-2xl border p-3.5 ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`;

export interface NextStepActions {
  isAdmin: boolean;
  /** Included nights whose sub-frames are on the server. */
  nightsWithFrames: number;
  canPlan: boolean;
  planning: boolean;
  onStack: () => void;
  onGetFrames: () => void;
  onPlan: () => void;
  onFinish: () => void;
  onReopen: () => void;
}

/** The one thing to do next with this project, from its state. The first match wins. It sits at the top of the goals card. */
export function NextStepCard({ project, actions, note }: { project: ProjectDetail; actions: NextStepActions; note?: string }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const { isAdmin } = actions;
  const goal = project.goal;
  const step = ((): { text: string; action?: { label: string; run: () => void; disabled?: boolean } } => {
    if (project.status === 'finished') return { text: t('detail.next.finished'), action: isAdmin ? { label: t('detail.reopen'), run: actions.onReopen } : undefined };
    if (project.nights.length === 0) return { text: t('detail.next.noNights') };
    if (actions.nightsWithFrames === 0) return { text: t('detail.next.needFrames'), action: isAdmin ? { label: t('detail.getSubs'), run: actions.onGetFrames } : undefined };
    if (project.unstackedNights > 0) return { text: t('unstacked', { count: project.unstackedNights }), action: isAdmin ? { label: t('stack'), run: actions.onStack } : undefined };
    if (goal && goal.leftSec > 0) {
      return {
        text: t('detail.next.collecting', { time: formatDuration(goal.leftSec) }),
        action: actions.canPlan ? { label: t('detail.plan'), run: actions.onPlan, disabled: actions.planning } : undefined,
      };
    }
    if (goal) return { text: t('detail.next.goalMet'), action: isAdmin ? { label: t('detail.finish'), run: actions.onFinish } : undefined };
    return { text: t('nothingNew') };
  })();
  return (
    <div className="p-3.5">
      <div className="flex items-center gap-2">
        <ArrowRight className="h-4 w-4 shrink-0 text-accent-500" aria-hidden="true" />
        <h2 className={`font-display text-[0.875rem] font-semibold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('detail.next.heading')}</h2>
      </div>
      <div className="mt-2 flex items-center justify-between gap-3 pl-6">
        <p className={`text-sm ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{step.text}</p>
        {step.action && <Button size="sm" className="shrink-0" disabled={step.action.disabled} onClick={step.action.run}>{step.action.label}</Button>}
      </div>
      {note && <p className={`mt-2 pl-6 text-xs ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{note}</p>}
    </div>
  );
}

/** Filter advice for the object's type, in the same shell as the goals above it. */
export function FilterAdviceCard({ recommendations }: { recommendations: FilterRecommendation }) {
  const { isDark } = useTheme();
  return (
    <div className={compactCardClass(isDark)}>
      <FilterRecommendationPanel recommendations={recommendations} isDark={isDark} bare />
    </div>
  );
}

/** How many more nights the goals need at the planner telescope's usual pace. Nothing without enough history. */
export function NightsAtThisPace({ objectId }: { objectId: string }) {
  const { t } = useTranslation('projects');
  const { isDark } = useTheme();
  const progress = useIntegrationProgressByLibraryId().get(objectId);
  const { nightRate } = usePlannerTelescope();
  const estimate = progress ? nightsNeeded(progress, nightRate) : null;
  if (!estimate) return null;
  return (
    <p className={`px-1 text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      {t('detail.moreNights', { count: estimate.nights, time: formatDuration(estimate.usableNightSec) })}
    </p>
  );
}

/** How high the object gets in darkness, month by month, from this site. */
export function SeasonCard({ raHours, decDegrees, site }: { raHours: number; decDegrees: number; site: ObservingSite }) {
  const { t } = useTranslation('projects');
  const { isDark, isNight, isSpace } = useTheme();
  const minAlt = site.minAlt ?? 20;
  const season = useMemo(
    () => computeBestImagingWindow(raHours, decDegrees, site.latitude!, site.longitude!, minAlt, site.timezone || undefined, windowPrefsOf(site)),
    [raHours, decDegrees, site, minAlt],
  );
  return (
    <SessionPanel title={t('detail.throughYear')} icon={CalendarDays}>
      <BestImagingChart
        compact
        months={season.months}
        windowStart={season.windowStart}
        windowEnd={season.windowEnd}
        minAlt={minAlt}
        isDark={isDark}
        isNight={isNight}
        isSpace={isSpace}
      />
    </SessionPanel>
  );
}

/** The few catalog facts that matter while planning a picture, and the framing preview. */
export function AboutCard({ catalogId, objectName, magnitude, distanceLy, size }: {
  catalogId: string;
  objectName: string;
  magnitude: number | null;
  distanceLy: number | null;
  size: string | null;
}) {
  const { t } = useTranslation('projects');
  const { t: tObs } = useTranslation('observations');
  const { t: tLibrary } = useTranslation('library');
  const { isDark } = useTheme();
  const [framing, setFraming] = useState(false);
  const facts = [
    size && { label: tObs('observationDetail.objectPanel.angularSize'), value: size },
    magnitude !== null && { label: tObs('observationDetail.objectPanel.magnitude'), value: magnitude.toFixed(2) },
    distanceLy !== null && { label: tObs('observationDetail.objectPanel.distance'), value: formatDistanceLy(distanceLy) },
  ].filter((f): f is { label: string; value: string } => !!f);
  if (facts.length === 0 && !FRAMING_MOSAIC_ENABLED) return null;
  return (
    <SessionPanel title={t('detail.about')} icon={Info}>
      {facts.length > 0 && (
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
          {facts.map(f => (
            <div key={f.label} className="contents">
              <dt className={isDark ? 'text-slate-400' : 'text-slate-500'}>{f.label}</dt>
              <dd className="text-right tabular-nums">{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {FRAMING_MOSAIC_ENABLED && (
        <Button variant="secondary" size="sm" className="mt-3 self-start" onClick={() => setFraming(true)}>
          <Frame className="h-4 w-4" />
          {tLibrary('objectDetail.framingMosaic')}
        </Button>
      )}
      {framing && <FramingModal catalogId={catalogId} objectName={objectName} isDark={isDark} onClose={() => setFraming(false)} />}
    </SessionPanel>
  );
}
