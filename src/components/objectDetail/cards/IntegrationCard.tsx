import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';
import { useTheme } from '../../../hooks/useTheme';
import { getIntegrationByFilter, getObjectSignalToNoise, goalExposureOf, type FilterIntegration } from '../../../lib/api/library';
import { formatDuration } from '../../../lib/captureMetrics';
import { Button } from '../../ui/Button';
import type { SuggestionTarget } from '../IntegrationSuggestionPanel';
import { ObjectIntegrationSection, SnrLine } from '../ObjectIntegrationSection';
import { CardDialog } from './CardDialog';
import { ShowAllButton, SideCard } from './SideCard';

const MAX_ROWS = 4;

/** Integration per filter against its goal, one line each. Goals are set in a dialog, so the card never grows into a
 *  form; the nights behind each filter are on the Nights tab. */
export function IntegrationCard({ objectId, isAdmin, suggestionTarget, fallbackIntegrationSec }: {
  objectId: string;
  isAdmin: boolean;
  suggestionTarget: SuggestionTarget | null;
  /** Integration known without sub-frames, from the stacked files. */
  fallbackIntegrationSec: number | null;
}) {
  const { t } = useTranslation('library');
  const { isDark } = useTheme();
  const [editing, setEditing] = useState(false);
  const [all, setAll] = useState(false);
  const { data } = useQuery({
    queryKey: ['integration-by-filter', objectId],
    queryFn: () => getIntegrationByFilter(objectId),
  });
  // How far each goal's filter is from a clean result, from the frames Frame Analysis measured.
  const { data: snr } = useQuery({
    queryKey: ['object-snr', objectId],
    queryFn: () => getObjectSignalToNoise(objectId),
  });
  const filters = data?.filters ?? [];
  // Under a minute and no goal is a stray frame, not something to read.
  const worth = filters.filter(f => f.goalSec || f.exposureSec >= 60);
  const rows = worth.length > 0 ? worth : filters;
  const shown = all ? rows : rows.slice(0, MAX_ROWS);
  const shot = rows.filter(f => f.frames > 0);
  const quiet = isDark ? 'text-slate-400' : 'text-slate-500';
  const nameOf = (f: FilterIntegration) => f.filter ?? t('objectDetail.integrationSection.noFilter');

  const measured = !!data && data.totalFrames > 0;
  const total = measured
    ? shot.length > 1
      ? t('objectDetail.integrationSection.summary', { total: formatDuration(data.totalExposureSec), count: shot.length })
      : formatDuration(data.totalExposureSec)
    : fallbackIntegrationSec
      ? t('objectDetail.integrationSection.summaryFromStacks', { total: formatDuration(fallbackIntegrationSec) })
      : data ? t('objectDetail.integrationSection.notMeasured') : undefined;

  return (
    <SideCard
      title={t('objectDetail.integrationSection.heading')}
      figure={total}
      summary={total}
      action={isAdmin && (
        <Button variant="secondary" size="sm" onClick={() => setEditing(true)}>
          {filters.some(f => f.goalSec) ? t('objectDetail.integrationSection.editGoals') : t('objectDetail.integrationSection.setGoal')}
        </Button>
      )}
    >
      {shown.length > 0 && (
        <ul className="mt-1">
          {shown.map(f => {
            // With no sub-frames the split per filter is unknown, so a single goal is measured against the whole.
            const done = !measured && rows.length === 1 && fallbackIntegrationSec ? fallbackIntegrationSec : goalExposureOf(f);
            const pct = f.goalSec ? Math.min(100, Math.round((done / f.goalSec) * 100)) : null;
            const clean = f.goalSec ? snr?.filters.find(s => s.filter === f.filter) : undefined;
            return (
              <li key={f.filter ?? ''} className="text-sm">
                <div className="flex min-h-9 items-center gap-3">
                  <span className={`min-w-10 max-w-28 truncate font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>{nameOf(f)}</span>
                  {pct === null ? (
                    <span className={`min-w-0 flex-1 truncate text-xs ${quiet}`}>{t('objectDetail.integrationSection.frames', { count: f.frames })}</span>
                  ) : (
                    <span
                      role="progressbar"
                      aria-valuemin={0}
                      aria-valuemax={100}
                      aria-valuenow={pct}
                      aria-label={nameOf(f)}
                      className={`h-1.5 min-w-0 flex-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-100'}`}
                    >
                      <span className={`block h-full rounded-full ${pct >= 100 ? 'bg-emerald-500' : 'bg-accent-500'}`} style={{ width: `${pct}%` }} />
                    </span>
                  )}
                  <span className={`shrink-0 text-xs tabular-nums ${quiet}`}>
                    {f.goalSec ? t('objectMedia.timeline.done', { done: formatDuration(done), goal: formatDuration(f.goalSec) }) : formatDuration(f.exposureSec)}
                  </span>
                </div>
                {clean && clean.measuredFrames > 0 && <div className="-mt-1 pb-1"><SnrLine snr={clean} isDark={isDark} /></div>}
              </li>
            );
          })}
        </ul>
      )}
      {rows.length > MAX_ROWS && (
        <ShowAllButton
          label={all ? t('objectDetail.cards.showFewer') : t('objectDetail.cards.showAllFilters', { count: rows.length })}
          expanded={all}
          onClick={() => setAll(a => !a)}
        />
      )}
      {!!data?.unreadableFrames && (
        <p className={`mt-1 flex items-start gap-1.5 text-xs ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          {t('objectDetail.integrationSection.unreadable', { count: data.unreadableFrames })}
        </p>
      )}
      {editing && (
        <CardDialog title={t('objectDetail.cards.goalsTitle')} onClose={() => setEditing(false)}>
          <ObjectIntegrationSection
            objectId={objectId}
            isAdmin={isAdmin}
            suggestionTarget={suggestionTarget}
            autoEdit
            bare
            onEditDone={() => setEditing(false)}
          />
        </CardDialog>
      )}
    </SideCard>
  );
}
