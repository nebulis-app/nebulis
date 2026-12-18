import { useTranslation } from 'react-i18next';
import { AlertTriangle, SquareStack, X } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import type { StackRun } from '../../lib/api/stacks';
import { formatDuration } from '../../lib/captureMetrics';
import { formatNumber } from '../../lib/formatLocale';
import { nightLabel, stackLabel } from '../../lib/stackLabels';
import { Modal } from '../ui/Modal';
import { CalibrationLine } from './CalibrationLine';

/** How a finished stack was made: what went in, what was left out and why, and the calibration used. */
export function StackReportView({ run, onClose }: { run: StackRun; onClose: () => void }) {
  const { t } = useTranslation('observations');
  const { isDark } = useTheme();
  const { report } = run;
  if (!report) return null;

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const strong = isDark ? 'text-slate-100' : 'text-slate-800';
  const rows: [string, React.ReactNode][] = [
    [t('stacking.report.stack'), stackLabel(run, t)],
    [t('stacking.report.frames'), t('stacking.report.framesOf', { used: report.framesUsed, total: report.framesTotal })],
    [t('stacking.report.exposure'), formatDuration(report.exposureSec)],
    [t('stackingExport.nights'), run.nights.map(nightLabel).join(' · ')],
    [t('stacking.report.calibration'), <CalibrationLine key="c" calibration={report.calibration} />],
    [t('stacking.rejection'), t(`stacking.rejections.${run.rejection}`)],
    [t('stacking.report.size'), `${report.width} × ${report.height} px`],
    ...(report.fwhmPx !== null ? [[t('stacking.report.starWidth'), `${formatNumber(report.fwhmPx, { maximumFractionDigits: 1 })} px`] as [string, string]] : []),
    [t('stacking.report.position'), report.solved ? t('stacking.report.solved') : t('stacking.report.notSolved')],
    [t('stacking.report.took'), formatDuration(report.seconds)],
  ];

  return (
    <Modal
      isOpen
      onClose={onClose}
      title={t('stacking.report.title')}
      className={`relative flex max-h-[90dvh] w-full max-w-lg flex-col rounded-3xl shadow-2xl ${isDark ? 'border border-slate-800 bg-slate-900' : 'bg-white'}`}
    >
      <div className={`flex items-center justify-between border-b px-5 py-4 ${isDark ? 'border-slate-800' : 'border-slate-100'}`}>
        <div className="flex items-center gap-2">
          <SquareStack className="h-4 w-4 text-accent-500" aria-hidden="true" />
          <h2 className={`font-display text-base font-semibold ${strong}`}>{t('stacking.report.title')}</h2>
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

      <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
        {report.warnings.map(w => (
          <p key={w} className={`flex items-start gap-2 ${isDark ? 'text-amber-400' : 'text-amber-700'}`}>
            <AlertTriangle className="mt-px h-3.5 w-3.5 shrink-0" aria-hidden="true" />
            {t(`stacking.warning.${w}`)}
          </p>
        ))}
        <dl className="grid grid-cols-[6.5rem_1fr] gap-x-3 gap-y-2 sm:grid-cols-[8.5rem_1fr]">
          {rows.map(([label, value]) => (
            <div key={label} className="contents">
              <dt className={muted}>{label}</dt>
              <dd className={`min-w-0 break-words tabular-nums ${strong}`}>{value}</dd>
            </div>
          ))}
        </dl>

        <section>
          <h3 className={`mb-1.5 font-semibold ${strong}`}>{t('stacking.report.leftOut', { count: report.leftOut.length })}</h3>
          {report.leftOut.length === 0
            ? <p className={muted}>{t('stacking.report.noneLeftOut')}</p>
            : (
              <ul className={`divide-y rounded-xl border ${isDark ? 'divide-slate-800 border-slate-800' : 'divide-slate-100 border-slate-200'}`}>
                {report.leftOut.map(({ name, reason }) => (
                  <li key={name} className="px-3 py-2">
                    <span className={`block break-all font-mono text-[0.6875rem] ${isDark ? 'text-slate-300' : 'text-slate-700'}`}>{name}</span>
                    <span className={muted}>{t(`stacking.leftOut.${reason}`)}</span>
                  </li>
                ))}
              </ul>
            )}
        </section>
      </div>
    </Modal>
  );
}
