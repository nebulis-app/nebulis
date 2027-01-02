import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { getObservations } from '../../lib/api/observations';
import { getIntegrationByFilter, getLibraryObjects, getObjectNightTotals, getStackingPlan, goalExposureOf } from '../../lib/api/library';
import { getFrameNights, type NightQueueReport } from '../../lib/api/frameAnalysis';
import { listJournal } from '../../lib/api/journal';
import { familyIds } from '../../lib/variantFamily';
import { entriesFor } from '../../lib/logbook';
import { dateFromKey } from '../../lib/nightWindow';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { nightQuality, worstCalibration, type CalibrationRow } from '../../lib/printReport';
import { PrintDocument, PrintFacts, PrintMark, PrintSection, PrintTable } from '../../components/print/PrintDocument';

const ROWS: CalibrationRow[] = ['dark', 'flat', 'bias'];
const nightLabel = (night: string) => formatDate(dateFromKey(night), { day: 'numeric', month: 'short', year: 'numeric' });

/**
 * An object on paper: its integration per filter against the goals, and every night with its frames, how many are kept,
 * whether it can be calibrated, and how many logbook entries and problems it has.
 */
export function ObjectReport() {
  const { objectId = '' } = useParams<{ objectId: string }>();
  const { t } = useTranslation('observations');
  const observations = useQuery({ queryKey: ['observations'], queryFn: getObservations, staleTime: 5 * 60 * 1000 });
  const integration = useQuery({ queryKey: ['integration-filters', objectId], queryFn: () => getIntegrationByFilter(objectId) });
  const totals = useQuery({ queryKey: ['object-night-totals', objectId], queryFn: () => getObjectNightTotals(objectId) });
  const objects = useQuery({ queryKey: ['library-objects'], queryFn: getLibraryObjects, staleTime: 5 * 60 * 1000 });
  // The object and its mosaics, as on its page: the integration below is the total of them all.
  const ids = familyIds(objects.data, objectId);
  const own = (observations.data ?? []).filter(o => ids.includes(o.objectId));
  const sessions = (totals.data?.sessions ?? []).filter(s => s.date !== 'unknown').reverse();
  const nights = sessions.map(s => s.date);
  const withSubs = sessions.filter(s => s.subFrames > 0).map(s => s.date);
  const withoutPicture = totals.data?.nightsWithoutPicture.length ?? 0;
  const frames = useQuery({
    queryKey: ['frame-analysis', objectId, 'nights', withSubs],
    queryFn: () => getFrameNights(objectId, withSubs, { includeVariants: true }),
    enabled: withSubs.length > 0 && !objects.isLoading,
  });
  const plan = useQuery({
    queryKey: ['night-calibration', objectId, withSubs.join(',')],
    queryFn: () => getStackingPlan(objectId, withSubs, false),
    enabled: withSubs.length > 0 && !objects.isLoading,
    retry: false,
  });
  const journal = useQuery({
    queryKey: ['journal', 'range', nights[nights.length - 1] ?? '', nights[0] ?? ''],
    queryFn: () => listJournal({ from: nights[nights.length - 1], to: nights[0] }),
    enabled: nights.length > 0,
  });

  const first = own.find(o => o.objectId === ids[0]) ?? own[0];
  const total = integration.data;

  return (
    <PrintDocument
      loading={observations.isLoading || objects.isLoading || totals.isLoading}
      waiting={[integration, frames, plan, journal].some(q => q.isLoading)}
      needs={[observations, objects, totals, integration, journal]}
      title={first?.objectName ?? objectId}
      subtitle={[t('printReport.object.kind'), first?.catalogId, first?.type, first?.constellation].filter(Boolean).join(' · ')}
    >
      <PrintSection title={t('printReport.object.summary')}>
        <PrintFacts facts={[
          [t('printReport.nights'), formatNumber(nights.length)],
          [t('printReport.integration'), totals.data ? formatDuration(totals.data.totalExposureSec) : null],
          [t('printReport.frames'), totals.data ? formatNumber(totals.data.totalFrames) : null],
        ]} />
        {total && total.filters.length > 0 && (
          <div className="mt-3">
            <PrintTable
              head={[t('printReport.filter'), t('printReport.frames'), t('printReport.integration'), t('printReport.goal')]}
              rows={total.filters.map(f => [
                f.filter ?? t('stackingExport.noFilter'),
                formatNumber(f.frames),
                formatDuration(f.exposureSec),
                f.goalSec ? `${formatDuration(f.goalSec)} (${formatNumber(Math.min(100, (goalExposureOf(f) / f.goalSec) * 100), { maximumFractionDigits: 0 })} %)` : '–',
              ])}
            />
          </div>
        )}
      </PrintSection>

      <PrintSection title={t('printReport.object.nights')}>
        <PrintTable
          head={[t('printReport.night.kind'), t('printReport.integration'), t('printReport.kept'), t('printReport.calibration'), t('printReport.logbook')]}
          rows={sessions.map(({ date, exposureSec: sec }) => {
            const queue = frames.data?.nights.find((n): n is NightQueueReport => !('error' in n) && n.date === date);
            const q = queue ? nightQuality(queue) : null;
            const groups = (plan.data?.groups ?? []).filter(g => g.night === date);
            const logged = entriesFor((journal.data ?? []).filter(e => e.night === date), ids);
            const problems = logged.filter(e => e.kind === 'problem').length;
            return [
              nightLabel(date),
              sec ? formatDuration(sec) : '–',
              q && q.total > 0 ? `${formatNumber(q.kept)} / ${formatNumber(q.total)}` : '–',
              groups.length > 0 ? (
                <span key="c" className="flex flex-wrap gap-1">
                  {ROWS.map(r => {
                    const s = worstCalibration(groups, r);
                    return <PrintMark key={r} tone={s}>{t(`stackingExport.row.${r}`)}: {t(`printReport.state.${s}`)}</PrintMark>;
                  })}
                </span>
              ) : '–',
              logged.length > 0
                ? <span key="j">{formatNumber(logged.length)}{problems > 0 && <> · <PrintMark tone="problem">{t('printReport.problems', { count: problems })}</PrintMark></>}</span>
                : '–',
            ];
          })}
        />
        {withoutPicture > 0 && <p className="mt-2 text-sm">{t('printReport.object.withoutPicture', { count: withoutPicture })}</p>}
      </PrintSection>
    </PrintDocument>
  );
}
