import type { SessionCaptureSummary, SessionFile } from '../types';
import { formatNumber } from './formatLocale';

/** The subset of react-i18next's `t` this plain (non-hook) function needs. */
type TFunc = (key: string, opts?: Record<string, unknown>) => string;

/**
 * The headline numbers for one observing night, rolled up from the two places
 * they can come from.
 *
 * The telescope's own sidecar wins wherever it has a value and the filename
 * parse is the fallback, so each figure appears once on the page and comes from
 * the better source. This used to be duplicated: a tile grid derived everything
 * from filenames while a Capture Settings card read the sidecar, and the two
 * could disagree about the same session.
 *
 * A null `exposureSec`/`gain`/`filter` on the summary means the night held
 * several runs that disagreed, which is why those come back as "Mixed" rather
 * than being dropped: mixed is information, absent would be misleading.
 */
export interface CaptureMetric {
  key: string;
  value: string;
  label: string;
  /** Second line under the value, for context the number alone can't carry. */
  hint?: string;
  /** The object page keeps hints in a tooltip. Set when this one has to be read there too. */
  showHint?: boolean;
  /** 0-100. The renderer draws a thin bar under the cell. */
  bar?: number;
}

/** Seconds as a compact "3h 29m" / "12m 30s". */
export function formatDuration(seconds: number): string {
  const h = Math.floor(seconds / 3600);
  const m = Math.floor((seconds % 3600) / 60);
  const s = Math.round(seconds % 60);
  if (h > 0) return m > 0 ? `${h}h ${m}m` : `${h}h`;
  if (m > 0) return s > 0 ? `${m}m ${s}s` : `${m}m`;
  return `${s}s`;
}

function filterDisplay(f: string, t: TFunc): string {
  const upper = f.toUpperCase();
  if (upper === 'LP') return 'LP';
  if (upper === 'IRCUT') return t('observationDetail.captureMetrics.irCut');
  return f;
}

/** A file name's exposure as seconds: "30.0s" → 30, "5ms" → 0.005, anything else → null. */
export function exposureSeconds(token: string): number | null {
  const value = parseFloat(token);
  if (!Number.isFinite(value) || value <= 0) return null;
  return /ms$/i.test(token) ? value / 1000 : value;
}

/** A night's totals from the server. `variants` is what the same night holds in the object's other folders, such as its
 *  mosaic: the object page adds them to the night, so the night's page names them beside its own figures. */
export interface NightTotals {
  integrationSec: number | null;
  framesStacked: number | null;
  variants?: { objectId: string; label: string; integrationSec: number | null; framesStacked: number | null }[];
}

export function buildCaptureMetrics({ capture, files, tempUnit, night, t }: {
  capture: SessionCaptureSummary | null | undefined;
  /** The night's totals as the object page counts them (sub-frames, the sidecar or every stack, re-stacks once). */
  night?: NightTotals | null;
  files: SessionFile[];
  tempUnit: 'celsius' | 'fahrenheit';
  t: TFunc;
}): CaptureMetric[] {
  // One of the night's own stacks before a DSO_Stacked file, whose name describes several nights.
  const stacks = files.filter(f => f.fileType === 'stacked');
  const stackedFile = stacks.find(f => !/^DSO_/i.test(f.name)) ?? stacks[0];
  const subCount = files.filter(f => f.fileType === 'sub').length;

  const parsedExposure = stackedFile?.exposure ? exposureSeconds(stackedFile.exposure) : null;
  const parsedFrames = stackedFile?.frameCount ?? null;

  // The server's figures are final, also when it says none: a combined stack's name counts the nights before it too.
  const frames = night ? night.framesStacked : capture?.framesStacked ?? parsedFrames;
  const exposureSec = capture?.exposureSec ?? parsedExposure;
  const integrationSec = night ? night.integrationSec : capture?.integrationSec
    ?? (parsedFrames && parsedExposure ? parsedFrames * parsedExposure : null);
  const elsewhere = (value: (v: NonNullable<NightTotals['variants']>[number]) => string | null) =>
    (night?.variants ?? []).flatMap(v => { const s = value(v); return s ? [`+${s} ${v.label}`] : []; });
  const hints = (...parts: (string | undefined)[]) => parts.filter(Boolean).join(' · ') || undefined;
  const filter = capture?.filter ?? stackedFile?.filter ?? null;
  const hasRuns = (capture?.runs ?? 0) > 1;

  const temp = (c: number) =>
    tempUnit === 'fahrenheit' ? `${Math.round(c * 9 / 5 + 32)}°F` : `${Math.round(c)}°C`;
  const tempRange = capture?.minTempC != null && capture.maxTempC != null
    ? (Math.round(capture.minTempC) === Math.round(capture.maxTempC)
      ? temp(capture.minTempC)
      : `${temp(capture.minTempC)} to ${temp(capture.maxTempC)}`)
    : null;

  // Frames kept out of frames attempted. The telescope discards frames it could
  // not stack, so "209 of 300" is a genuinely different number from the file
  // count and is not derivable from the files on disk.
  const attempted = capture?.framesTaken ?? capture?.framesPlanned ?? null;
  const attemptedLabel = capture?.framesTaken != null
    ? t('observationDetail.captureMetrics.ofTaken', { count: capture.framesTaken })
    : capture?.framesPlanned != null ? t('observationDetail.captureMetrics.ofPlanned', { count: capture.framesPlanned }) : undefined;
  const keptPct = frames != null && attempted
    ? Math.min(100, Math.round((frames / attempted) * 100))
    : undefined;

  const metrics: CaptureMetric[] = [];
  if (integrationSec != null) {
    metrics.push({
      key: 'integration',
      value: formatDuration(integrationSec),
      label: t('observationDetail.captureMetrics.integration'),
      hint: hints(
        hasRuns ? t('observationDetail.captureMetrics.runsHint', { count: capture?.runs ?? 0 }) : undefined,
        ...elsewhere(v => (v.integrationSec ? formatDuration(v.integrationSec) : null)),
      ),
    });
  }
  if (frames != null) {
    metrics.push({
      key: 'frames',
      value: formatNumber(frames),
      label: t('observationDetail.captureMetrics.framesStacked'),
      hint: hints(attemptedLabel, ...elsewhere(v => (v.framesStacked ? formatNumber(v.framesStacked) : null))),
      bar: keptPct,
    });
  }
  if (exposureSec != null) metrics.push({ key: 'exposure', value: `${exposureSec}s`, label: t('observationDetail.captureMetrics.exposure') });
  else if (hasRuns) metrics.push({ key: 'exposure', value: t('observationDetail.captureMetrics.mixed'), label: t('observationDetail.captureMetrics.exposure') });
  if (capture?.gain != null) metrics.push({ key: 'gain', value: String(capture.gain), label: t('observationDetail.captureMetrics.gain') });
  else if (hasRuns) metrics.push({ key: 'gain', value: t('observationDetail.captureMetrics.mixed'), label: t('observationDetail.captureMetrics.gain') });
  if (filter) metrics.push({ key: 'filter', value: filterDisplay(filter, t), label: t('observationDetail.captureMetrics.filter') });
  if (tempRange) metrics.push({ key: 'sensor', value: tempRange, label: t('observationDetail.captureMetrics.sensor') });
  if (subCount > 0) metrics.push({ key: 'subs', value: formatNumber(subCount), label: t('observationDetail.captureMetrics.subframes') });

  return metrics;
}
