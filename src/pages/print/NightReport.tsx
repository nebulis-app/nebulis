import { useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { getObservationDetail } from '../../lib/api/observations';
import { listTelescopes } from '../../lib/api/telescopes';
import { gearLabel, listGear } from '../../lib/api/gear';
import { filterForFrameName, nightGearParts, rigGear } from '../../lib/opticalGear';
import { getIntegrationByFilter, getStackingPlan, type StackingPlanGroup } from '../../lib/api/library';
import { getFrameNights, type NightQueueReport } from '../../lib/api/frameAnalysis';
import { listJournal } from '../../lib/api/journal';
import { byTime, clockLabel, entriesFor } from '../../lib/logbook';
import { dateFromKey } from '../../lib/nightWindow';
import { useTempUnit } from '../../hooks/useTempUnit';
import { useWindUnit } from '../../hooks/useWindUnit';
import { formatWind } from '../../lib/forecastScore';
import { formatDuration } from '../../lib/captureMetrics';
import { formatDate, formatNumber } from '../../lib/formatLocale';
import { calibrationState, issuesOf, nightIntegration, nightQuality, sessionClock as clock, type CalibrationRow } from '../../lib/printReport';
import { PrintDocument, PrintFacts, PrintMark, PrintSection, PrintTable } from '../../components/print/PrintDocument';

const ROWS: CalibrationRow[] = ['dark', 'flat', 'bias'];
const nightTitle = (night: string) => formatDate(dateFromKey(night), { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });

/**
 * One object's night on paper: what was shot, how much of it is worth keeping, what calibrates it, the conditions, the
 * notes and the logbook. Every figure is the one the night page and the stacking export show.
 */
export function NightReport() {
  const { objectId = '', date = '' } = useParams<{ objectId: string; date: string }>();
  const { t } = useTranslation('observations');
  const detail = useQuery({ queryKey: ['observation', objectId, date], queryFn: () => getObservationDetail(objectId, date) });
  const integration = useQuery({ queryKey: ['integration-filters', objectId], queryFn: () => getIntegrationByFilter(objectId) });
  const frames = useQuery({ queryKey: ['frame-analysis', objectId, 'nights', [date]], queryFn: () => getFrameNights(objectId, [date], { includeVariants: true }) });
  const plan = useQuery({ queryKey: ['night-calibration', objectId, date], queryFn: () => getStackingPlan(objectId, [date], false), retry: false });
  const journal = useQuery({ queryKey: ['journal', 'night', date], queryFn: () => listJournal({ night: date }) });
  const telescopes = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes });
  const gearList = useQuery({ queryKey: ['gear'], queryFn: listGear });
  const tempUnit = useTempUnit();
  const windUnit = useWindUnit();
  const temp = (c: number) => `${formatNumber(tempUnit === 'fahrenheit' ? c * 9 / 5 + 32 : c, { maximumFractionDigits: 1 })} °${tempUnit === 'fahrenheit' ? 'F' : 'C'}`;

  const o = detail.data;
  const perFilter = nightIntegration(integration.data, date);
  const queue = frames.data?.nights.find((n): n is NightQueueReport => !('error' in n));
  const quality = queue ? nightQuality(queue) : null;
  const groups = (plan.data?.groups ?? []).filter(g => g.night === date);
  const logbook = byTime(entriesFor(journal.data ?? [], [objectId]));
  const w = o?.weather;
  const span = [clock(o?.startTime ?? null), clock(o?.endTime ?? null)].filter(Boolean).join(' – ');
  const totalSec = perFilter.reduce((s, f) => s + f.exposureSec, 0) || o?.night?.integrationSec || 0;
  const totalFrames = perFilter.reduce((s, f) => s + f.frames, 0) || o?.night?.framesStacked || o?.subFrameCount || 0;
  // The night's hardware, as the night page shows it: tube, reducer, camera and the filters, by their gear.
  const config = telescopes.data?.find(s => s.id === o?.telescopeId)?.opticalConfigs.find(c => c.id === o?.optics?.configId) ?? null;
  const hardware = nightGearParts(o?.telescopeId, config, gearList.data ?? [], o?.optics?.fileCamera ?? null, []).join(' · ');
  const rigFilters = rigGear(o?.telescopeId, gearList.data ?? []).filters;
  const filterGear = (name: string | null) => {
    const item = name ? filterForFrameName(rigFilters, name) : null;
    return item ? `${gearLabel(item)} (${name})` : null;
  };

  return (
    <PrintDocument
      loading={detail.isLoading}
      waiting={[integration, frames, plan, journal, telescopes, gearList].some(q => q.isLoading)}
      needs={[detail, integration, journal]}
      title={o ? `${o.objectName}` : objectId}
      subtitle={[t('printReport.night.kind'), nightTitle(date), o?.catalogId, o?.type, o?.constellation].filter(Boolean).join(' · ')}
    >
      <PrintSection title={t('printReport.night.summary')}>
        <PrintFacts facts={[
          [t('printReport.integration'), totalSec ? formatDuration(totalSec) : null],
          [t('printReport.frames'), totalFrames ? formatNumber(totalFrames) : null],
          [t('printReport.time'), span || null],
          [t('printReport.site'), o?.locationLabel ?? null],
          [t('printReport.hardware'), hardware || null],
        ]} />
        {perFilter.length > 0 && (
          <div className="mt-3">
            <PrintTable
              head={[t('printReport.filter'), t('printReport.frames'), t('printReport.integration')]}
              rows={perFilter.map(f => [filterGear(f.filter) ?? f.filter ?? t('stackingExport.noFilter'), formatNumber(f.frames), formatDuration(f.exposureSec)])}
            />
          </div>
        )}
      </PrintSection>

      {quality && quality.total > 0 && (
        <PrintSection title={t('printReport.quality')}>
          <PrintFacts facts={[
            [t('printReport.kept'), `${formatNumber(quality.kept)} / ${formatNumber(quality.total)}`],
            [t('printReport.rejected'), formatNumber(quality.rejected)],
            [t('printReport.gradedBad'), formatNumber(quality.bad)],
            [t('printReport.measured'), `${formatNumber(quality.measured)} / ${formatNumber(quality.total)}`],
          ]} />
        </PrintSection>
      )}

      {groups.length > 0 && (
        <PrintSection title={t('printReport.calibration')}>
          <PrintTable
            head={[t('printReport.lights'), ...ROWS.map(r => t(`stackingExport.row.${r}`))]}
            rows={groups.map(g => [
              <span key="l">{groupLabel(g)}<br /><span className="text-slate-500">{t('stackingExport.lightsKept', { kept: g.kept, total: g.frames })}</span></span>,
              ...ROWS.map(r => calibrationCell(g, r)),
            ])}
          />
        </PrintSection>
      )}

      {w && (
        <PrintSection title={t('printReport.conditions')}>
          <PrintFacts facts={[
            [t('printReport.temperature'), w.temperature !== null ? temp(w.temperature) : null],
            [t('printReport.dewPoint'), w.dewPoint !== null ? temp(w.dewPoint) : null],
            [t('printReport.humidity'), w.humidity !== null ? `${formatNumber(w.humidity)} %` : null],
            [t('printReport.cloudCover'), w.cloudCover !== null ? `${formatNumber(w.cloudCover)} %` : null],
            [t('printReport.wind'), w.windSpeed !== null ? formatWind(w.windSpeed, windUnit) : null],
          ]} />
        </PrintSection>
      )}

      {o?.note?.notes && (
        <PrintSection title={t('printReport.notes')}>
          <p className="whitespace-pre-line">{o.note.notes}</p>
        </PrintSection>
      )}

      <PrintSection title={t('printReport.logbook')}>
        {logbook.length === 0 ? <p className="text-slate-500">{t('logbook.empty')}</p> : (
          <PrintTable
            head={[t('logbook.time'), t('logbook.kindLabel'), t('logbook.text')]}
            rows={logbook.map(e => [
              <span key="t" className="tabular-nums">{clockLabel(e)}</span>,
              <PrintMark key="k" tone={e.kind ?? 'note'}>{t(`logbook.kind.${e.kind ?? 'note'}`)}</PrintMark>,
              <span key="b" className="whitespace-pre-line">{[e.title, e.body].filter(Boolean).join('\n')}</span>,
            ])}
          />
        )}
      </PrintSection>
    </PrintDocument>
  );

  function groupLabel(g: StackingPlanGroup): string {
    return [
      g.filter ?? t('stackingExport.noFilter'),
      g.exposureSec !== null ? `${g.exposureSec}s` : null,
      g.gain !== null ? t('stackingExport.gain', { value: g.gain }) : null,
      g.cameraAngleDeg != null ? `${g.cameraAngleDeg}°` : null,
    ].filter(Boolean).join(' · ');
  }

  function calibrationCell(g: StackingPlanGroup, row: CalibrationRow) {
    const state = calibrationState(g, row);
    const pick = row === 'dark' ? g.dark : row === 'flat' ? g.flat : (g.flatDark ?? g.bias);
    const issues = issuesOf(g, row);
    return (
      <span key={row} className="block">
        <PrintMark tone={state}>{t(`printReport.state.${state}`)}</PrintMark>
        {pick && <span className="mt-0.5 block break-all font-mono text-[8pt] text-slate-600">{pick.name} ({pick.fileCount})</span>}
        {issues.map(i => (
          <span key={i.code} className="mt-0.5 block text-[8pt] text-slate-600">
            {t(`stackingExport.issue.${i.code}`, { ...i.params, exposure: g.exposureSec ?? '?', gain: g.gain ?? '?', bin: g.binning ?? '?', filter: g.filter ?? '?' })}
          </span>
        ))}
      </span>
    );
  }
}
