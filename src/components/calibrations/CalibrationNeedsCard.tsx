import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertCircle, AlertTriangle, CheckCircle2, ChevronDown, Loader2 } from 'lucide-react';
import { getCalibrationNeeds, type CalibrationNeed, type CalibrationNeedNight } from '../../lib/api/library';
import { describeNearest, needRig, needSettings } from '../../lib/calibrationDiff';
import { formatDate } from '../../lib/formatLocale';
import { Sec } from '../settings/SettingsUI';
import { Select } from '../ui/Select';

/** The periods offered, in days. */
const NEED_PERIODS = [7, 30, 90] as const;

const nightDate = (night: string) => formatDate(new Date(`${night}T12:00:00`), { day: 'numeric', month: 'short', year: 'numeric' });
const nightHref = (n: CalibrationNeedNight) => `/observations/${encodeURIComponent(n.objectId)}/${encodeURIComponent(n.night)}`;

/**
 * What the calibration library is missing for the recent nights, as what to shoot: one line per set, with the nights
 * waiting for it and, when the library holds something close, why that set does not fit. The same match as the
 * stacking export, so a line here is a hole in an export of those nights.
 */
export function CalibrationNeedsCard({ isDark }: { isDark: boolean }) {
  const { t } = useTranslation('library');
  const [days, setDays] = useState<number>(30);
  const { data, isLoading, error } = useQuery({
    queryKey: ['calibration-needs', days],
    queryFn: () => getCalibrationNeeds(days),
    staleTime: 60_000,
    retry: false,
  });
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  const period = (
    <Select value={String(days)} onChange={e => setDays(Number(e.target.value))} aria-label={t('calibrations.needs.periodLabel')} className="w-auto">
      {NEED_PERIODS.map(d => <option key={d} value={d}>{t('calibrations.needs.period', { count: d })}</option>)}
    </Select>
  );

  return (
    <Sec title={t('calibrations.needs.title')} description={t('calibrations.needs.lead')} isDark={isDark} actions={period}>
      {isLoading && (
        <p className={`flex items-center gap-2 px-4 py-4 text-sm ${muted}`}>
          <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
          {t('calibrations.needs.loading')}
        </p>
      )}
      {!isLoading && error && (
        <p className={`flex items-center gap-2 px-4 py-4 text-sm ${muted}`}>
          <AlertCircle className="h-4 w-4 text-red-500" aria-hidden="true" />
          {t('calibrations.needs.error')}
        </p>
      )}
      {data && data.nights === 0 && (
        <p className={`px-4 py-4 text-sm ${muted}`}>{t('calibrations.needs.noNights', { count: data.days })}</p>
      )}
      {data && data.nights > 0 && data.needs.length === 0 && (
        <p className={`flex items-center gap-2 px-4 py-4 text-sm ${isDark ? 'text-emerald-300' : 'text-emerald-700'}`}>
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t('calibrations.needs.allGood', { count: data.nights })}
        </p>
      )}
      {data && data.needs.length > 0 && (
        <>
          <p className={`px-4 pt-4 text-sm ${muted}`}>
            {t('calibrations.needs.summary', { count: data.needs.length, nights: data.nights })}
          </p>
          <ul className={`divide-y ${isDark ? 'divide-slate-800/50' : 'divide-slate-100'}`}>
            {data.needs.map(need => <NeedRow key={needKey(need)} need={need} isDark={isDark} />)}
          </ul>
        </>
      )}
      {data && data.warnings.length > 0 && <Warnings warnings={data.warnings} isDark={isDark} />}
    </Sec>
  );
}

const needKey = (n: CalibrationNeed) => [n.kind, n.camera, n.telescope, n.filter, n.cameraAngleDeg, n.exposureSec, n.gain, n.offset, n.binning, n.sensorTempC].join('|');

function NeedRow({ need, isDark }: { need: CalibrationNeed; isDark: boolean }) {
  const { t } = useTranslation('library');
  const [open, setOpen] = useState(false);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const rig = needRig(need);
  return (
    <li className="px-4 py-3">
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className="flex w-full items-start gap-3 text-left">
        <AlertCircle className={`mt-0.5 h-4 w-4 shrink-0 ${isDark ? 'text-red-400' : 'text-red-600'}`} aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className={`block text-sm font-medium ${isDark ? 'text-white' : 'text-slate-900'}`}>
            {t(`calibrations.needs.kind.${need.kind}`)}
            <span className={`font-normal ${muted}`}>{' · '}{needSettings(need, t).join(' · ')}</span>
          </span>
          {rig && <span className={`block text-xs ${muted}`}>{rig}</span>}
          {need.nearest && <span className={`mt-1 block text-xs ${isDark ? 'text-amber-300' : 'text-amber-700'}`}>{describeNearest(need.nearest, t)}</span>}
        </span>
        <span className={`shrink-0 text-right text-xs ${muted}`}>
          {t('calibrations.needs.waiting', { count: need.frames })}
          <br />
          {t('calibrations.needs.nights', { count: need.nights.length })}
        </span>
        <ChevronDown className={`mt-0.5 h-4 w-4 shrink-0 transition ${open ? 'rotate-180' : ''} ${muted}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="mt-2 flex flex-wrap gap-1.5 pl-7">
          {need.nights.map(n => (
            <li key={`${n.objectId}|${n.night}`}>
              <Link
                to={nightHref(n)}
                className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs transition ${
                  isDark ? 'bg-slate-800 text-slate-300 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
                }`}
              >
                {n.objectName ?? n.objectId}
                <span className={muted}>{nightDate(n.night)}</span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </li>
  );
}

function Warnings({ warnings, isDark }: { warnings: (CalibrationNeedNight & { codes: string[] })[]; isDark: boolean }) {
  const { t } = useTranslation('library');
  const [open, setOpen] = useState(false);
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <div className={`border-t px-4 py-3 ${isDark ? 'border-slate-800/50' : 'border-slate-100'}`}>
      <button type="button" onClick={() => setOpen(o => !o)} aria-expanded={open} className={`flex w-full items-center gap-2 text-left text-sm ${muted}`}>
        <AlertTriangle className={`h-4 w-4 shrink-0 ${isDark ? 'text-amber-300' : 'text-amber-600'}`} aria-hidden="true" />
        <span className="flex-1">{t('calibrations.needs.warnings', { count: warnings.length })}</span>
        <ChevronDown className={`h-4 w-4 shrink-0 transition ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
      </button>
      {open && (
        <ul className="mt-2 space-y-1.5 pl-6">
          {warnings.map(w => (
            <li key={`${w.objectId}|${w.night}`} className="text-xs">
              <Link to={nightHref(w)} className={`font-medium hover:underline ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                {w.objectName ?? w.objectId} · {nightDate(w.night)}
              </Link>
              <span className={muted}>{': '}{w.codes.map(c => t(`calibrations.needs.warning.${c}`)).join(', ')}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
