import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { getNativeImaging, getSeestarHealth, getSeestarTarget } from '../../lib/api/seestarControl';
import { formatDuration } from '../../lib/captureMetrics';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import { PICTURE_GLASS } from './pictureGlass';
import { FrameChip } from './RunOverlays';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';

interface Props {
  id: string;
  /** The target's name, as written on the picture. */
  name: string | null;
  /** Only an admin can read the frame measurements. */
  canControl: boolean;
  /** False leaves the figures strip off, so something else (the planet controls) can have the foot of the picture. */
  showFigures?: boolean;
}

interface Stat { label: string; value: string; note?: string }

/**
 * The enlarged picture's caption: the target's name across the top, and along the foot the figures that matter (frames stacked,
 * integration, exposure, star size). It reads
 * the same queries as the page (the telescope's run, its share and the frame measurements), so nothing is fetched twice, and it leaves out
 * any figure that is not known rather than drawing a dash.
 */
export function PictureStatsOverlay({ id, name, canControl, showFigures = true }: Props) {
  const { t } = useTranslation('settings');
  const streaming = useStreamLive(id);
  const run = useQuery({ queryKey: NATIVE_IMAGING_KEY(id), queryFn: () => getNativeImaging(id), refetchInterval: q => (streaming ? STREAM_SAFETY_POLL_MS : q.state.data?.running ? 2000 : 5000), retry: false });
  const share = useQuery({ queryKey: ['seestar-target', id], queryFn: () => getSeestarTarget(id), refetchInterval: 15_000, retry: false });
  const running = run.data?.running === true;
  const health = useQuery({ queryKey: ['seestar-health', id], queryFn: () => getSeestarHealth(id), refetchInterval: running ? 5_000 : 20_000, retry: false, enabled: canControl });

  const session = share.data?.imaging ? share.data.session : null;
  const stack = running ? run.data?.stack : null;
  const exposureS = (running ? run.data?.exposureS : null) ?? session?.exposureS ?? null;
  // The recent average once there are enough frames for one; until then the last frame measured.
  const fwhm = health.data?.assessment.recent?.fwhm ?? health.data?.frames.filter(f => f.fwhm !== null).at(-1)?.fwhm ?? null;

  const stats: Stat[] = [];
  const stacked = stack?.stacked ?? null;
  const dropped = stack?.dropped ?? null;
  if (stacked !== null) {
    stats.push({ label: t('telescopeControl.stage.framesStacked'), value: String(stacked), note: dropped ? t('telescopeControl.stage.dropped', { count: dropped }) : undefined });
  } else if (session) {
    stats.push({ label: t('telescopeControl.stage.framesStacked'), value: String(session.frames) });
  }
  // The live stack's own integration is what it has stacked so far; the share's total counts every frame the scope has written.
  const integrationS = stacked !== null && exposureS !== null ? stacked * exposureS : session?.integrationS ?? null;
  if (integrationS !== null && integrationS > 0) stats.push({ label: t('telescopeControl.target.integration'), value: formatDuration(integrationS) });
  if (exposureS !== null) stats.push({ label: t('telescopeControl.target.exposure'), value: t('telescopeControl.capture.seconds', { count: exposureS }) });
  if (fwhm !== null) stats.push({ label: t('telescopeControl.health.starSize'), value: t('telescopeControl.health.px', { value: fwhm.toFixed(1) }) });

  if (!name && stats.length === 0) return null;
  const live = running || session !== null;
  const state = live ? t('telescopeControl.target.imagingNow') : t('telescopeControl.target.pointingAt');

  // Frosted glass: the picture shows through, blurred, so the text reads on any sky without a dark band over the stars.
  const GLASS = `rounded-xl ${PICTURE_GLASS}`;

  return (
    <>
      <div className="pointer-events-none absolute left-3 top-3 max-w-[calc(100%-4.5rem)]">
        <div className={`${GLASS} inline-flex max-w-full items-center gap-2 px-3 py-1.5 text-white`}>
          <span className={`h-1.5 w-1.5 shrink-0 rounded-full ${live ? 'animate-pulse bg-emerald-400' : 'bg-white/50'}`} role="img" aria-label={state} />
          {name && <span className="truncate font-display text-sm font-semibold leading-tight">{name}</span>}
          <span className="shrink-0 text-[0.625rem] font-medium text-white/60">{state}</span>
        </div>
      </div>
      {showFigures && stats.length > 0 && stacked !== null && (
        <div className="pointer-events-none absolute bottom-[4.75rem] left-3"><FrameChip countdownOnly stacked={stacked} dropped={dropped} exposureS={exposureS} /></div>
      )}
      {showFigures && stats.length > 0 && (
        <dl className={`${GLASS} pointer-events-none absolute inset-x-3 bottom-3 flex items-start justify-around gap-3 px-3 py-2 text-white`} role="status" aria-live="off">
          {stats.map(({ label, value, note }) => (
            <div key={label} className="min-w-0 text-center">
              <dd className="font-display text-sm font-semibold leading-tight tabular-nums">
                {value}
                {note && <span className="ml-1 text-[0.625rem] font-medium text-white/60">{note}</span>}
              </dd>
              <dt className="mt-0.5 truncate text-[0.625rem] font-medium leading-tight text-white/60">{label}</dt>
            </div>
          ))}
        </dl>
      )}
    </>
  );
}
