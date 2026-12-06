import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, CheckCircle2, Loader2, XCircle } from 'lucide-react';
import { useTheme } from '../../hooks/useTheme';
import { Tip } from '../ui/Tip';
import type { StackingPlanGroup } from '../../lib/api/library';
import { describeNearest } from '../../lib/calibrationDiff';
import { CALIBRATION_KINDS, ISSUE_KIND, calibrationHref, groupStatus, nightStatus, type CalibrationKind, type CalibrationStatus } from '../../lib/nightCalibration';

/**
 * A night's calibration at a glance: darks, flats and bias (or flat darks), each marked found, found with
 * something to check, or missing. The hover says which set each group of lights gets, or why it gets none: the same
 * match the stacking export makes.
 */
export function NightCalibration({ groups, loading }: { groups: StackingPlanGroup[] | undefined; loading: boolean }) {
  const { t } = useTranslation('observations');
  const { t: tLibrary } = useTranslation('library');
  const { isDark } = useTheme();
  const muted = isDark ? 'text-slate-500' : 'text-slate-400';

  if (!groups) {
    return loading
      ? <Loader2 className={`h-3.5 w-3.5 animate-spin ${muted}`} aria-label={t('stackingExport.nightCalibration.loading')} />
      : <span className={`text-sm ${muted}`}>–</span>;
  }
  if (groups.length === 0) return <span className={`text-sm ${muted}`}>–</span>;
  if (groups.every(g => g.precalibrated)) {
    return <span className={`text-xs ${muted}`}>{t('stackingExport.nightCalibration.precalibrated')}</span>;
  }

  const multi = groups.length > 1;
  return (
    <span className="relative z-10 flex flex-wrap items-center gap-1">
      {CALIBRATION_KINDS.map(kind => {
        const status = nightStatus(groups, kind);
        return (
          <Tip key={kind} text={detail(kind, groups, multi)}>
            {/* To the set on the Calibrations page, or to where that type's sets are when the night has none. */}
            <Link to={calibrationHref(groups, kind)} className="rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500">
              <Chip label={t(`stackingExport.row.${kind}`)} statusText={t(`stackingExport.nightCalibration.status.${status}`)} status={status} isDark={isDark} />
            </Link>
          </Tip>
        );
      })}
    </span>
  );

  /** One line per group of lights: the set it gets, or why it gets none. */
  function detail(kind: CalibrationKind, all: StackingPlanGroup[], several: boolean): string {
    const lines = all.map(g => {
      const status = groupStatus(g, kind);
      const head = several ? `${groupLabel(g)}: ` : '';
      const issues = g.issues.filter(i => ISSUE_KIND[i.code] === kind);
      // The issue, then the closest set the library has and what keeps it out.
      const issueText = issues.flatMap(i => [
        t(`stackingExport.issue.${i.code}`, {
          ...i.params, exposure: g.exposureSec ?? '?', gain: g.gain ?? '?', bin: g.binning ?? '?', filter: g.filter ?? '?',
        }),
        ...(i.nearest ? [describeNearest(i.nearest, tLibrary)] : []),
      ]);
      if (status === 'none') return `${head}${t(g.precalibrated ? 'stackingExport.precalibrated' : 'stackingExport.nightCalibration.notNeeded')}`;
      const pick = kind === 'dark' ? g.dark : kind === 'flat' ? g.flat : (g.flatDark ?? g.bias);
      const found = pick
        ? `${pick.name} (${[t('stackingExport.frames', { count: pick.fileCount }), pick.source === 'attached' ? t('stackingExport.attached') : null].filter(Boolean).join(', ')})`
        : null;
      return `${head}${[found, ...issueText].filter(Boolean).join('. ')}`;
    });
    return `${t(`stackingExport.row.${kind}`)}\n${lines.join('\n')}`;
  }

  function groupLabel(g: StackingPlanGroup): string {
    return [
      g.filter ?? t('stackingExport.noFilter'),
      g.exposureSec !== null ? `${g.exposureSec}s` : null,
      g.cameraAngleDeg != null ? `${g.cameraAngleDeg}°` : null,
    ].filter(Boolean).join(' · ');
  }
}

function Chip({ label, statusText, status, isDark }: { label: string; statusText: string; status: CalibrationStatus; isDark: boolean }) {
  const tone: Record<CalibrationStatus, string> = {
    ok: isDark ? 'bg-emerald-500/10 text-emerald-300' : 'bg-emerald-50 text-emerald-700',
    warn: isDark ? 'bg-amber-500/10 text-amber-300' : 'bg-amber-50 text-amber-700',
    missing: isDark ? 'bg-red-500/10 text-red-300' : 'bg-red-50 text-red-700',
    none: isDark ? 'bg-slate-800 text-slate-500' : 'bg-slate-100 text-slate-400',
  };
  const Icon = status === 'ok' ? CheckCircle2 : status === 'warn' ? AlertTriangle : status === 'missing' ? XCircle : null;
  return (
    <span className={`inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 text-[0.6875rem] font-medium transition hover:brightness-125 ${tone[status]}`}>
      {Icon && <Icon className="h-3 w-3" aria-hidden="true" />}
      {label}
      {/* The color and the icon say it on screen; this says it to a screen reader. */}
      <span className="sr-only">: {statusText}</span>
    </span>
  );
}
