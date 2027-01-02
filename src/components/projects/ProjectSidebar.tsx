import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useTheme } from '../../hooks/useTheme';
import { usePlannerTelescope } from '../../hooks/usePlannerTelescope';
import { useIntegrationProgressByLibraryId } from '../../hooks/useIntegrationProgress';
import { nightsNeeded } from '../../lib/nightsNeeded';
import { formatDistanceLy } from '../../lib/observationDisplay';
import { formatDuration } from '../../lib/captureMetrics';
import { FRAMING_MOSAIC_ENABLED } from '../../lib/framingMosaic';
import { FilterRecommendationPanel } from '../ui/FilterRecommendationPanel';
import type { FilterRecommendation } from '../../lib/filterRecommendations';
import { textLinkClass } from '../ui/buttonClass';
import { FramingModal } from '../catalogs/FramingModal';

/** The one panel beside the tabs. Each child is a section of it, with a line between them. */
export function ProjectSidePanel({ children }: { children: ReactNode }) {
  const { isDark } = useTheme();
  return (
    <div className={`divide-y overflow-clip rounded-2xl border ${isDark ? 'divide-slate-800 border-slate-800 bg-slate-900' : 'divide-slate-200 border-slate-200 bg-white'}`}>
      {children}
    </div>
  );
}

/** Filter advice for the object's type, under the goals. */
export function FilterAdviceCard({ recommendations }: { recommendations: FilterRecommendation }) {
  const { isDark } = useTheme();
  return (
    <div className="p-4">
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
    <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
      {t('detail.moreNights', { count: estimate.nights, time: formatDuration(estimate.usableNightSec) })}
    </p>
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
    <section className="p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className={`text-sm font-semibold ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{t('detail.about')}</h2>
        {FRAMING_MOSAIC_ENABLED && (
          <button type="button" onClick={() => setFraming(true)} className={`rounded-lg py-1 text-xs ${textLinkClass(isDark)}`}>
            {tLibrary('objectDetail.framingMosaic')}
          </button>
        )}
      </div>
      {facts.length > 0 && (
        <dl className="mt-2 space-y-1.5 text-sm">
          {facts.map(f => (
            <div key={f.label} className="flex justify-between gap-3">
              <dt className={isDark ? 'text-slate-400' : 'text-slate-500'}>{f.label}</dt>
              <dd className={`text-right font-medium tabular-nums ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{f.value}</dd>
            </div>
          ))}
        </dl>
      )}
      {framing && <FramingModal catalogId={catalogId} objectName={objectName} isDark={isDark} onClose={() => setFraming(false)} />}
    </section>
  );
}
