import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Info } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { getNativeImaging, getSeestarTarget } from '../../lib/api/seestarControl';
import { NATIVE_IMAGING_KEY } from './ops/helpers';
import { getCatalogObjectInfo } from '../../lib/api/catalog';
import { formatDuration } from '../../lib/captureMetrics';
import { Tip } from '../ui/Tip';
import { NowImagingInfoModal } from './NowImagingInfoModal';
import { useRunFigures } from '../../hooks/useRunFigures';
import type { ScopeTelemetry } from '../../lib/api/seestarScope';
import { STREAM_SAFETY_POLL_MS, useStreamLive } from '../../hooks/useControlStream';
import { useControlClock } from '../../hooks/useControlClock';

interface Props {
  isDark: boolean;
  /** Telescope profile id. */
  id: string;
  /** What the telescope reports, for the figures of a run (frames thrown away, battery, goal). */
  telemetry?: ScopeTelemetry | null;
  timeZone?: string;
}

const POLL_MS = 15_000;

/**
 * The session at the head of the page: what is being imaged, with the catalog's picture and facts, and the few figures that say how the
 * run is going, read from the frames the telescope writes to its own share. When nothing is being written it shows the catalog object
 * nearest where the mount points, marked as a guess. Nothing at all when none of that is known.
 */
export function NowImagingCard({ isDark, id, telemetry = null, timeZone }: Props) {
  const { clock } = useControlClock();
  const { t } = useTranslation('settings');
  const [infoOpen, setInfoOpen] = useState(false);
  const target = useQuery({
    queryKey: ['seestar-target', id],
    queryFn: () => getSeestarTarget(id),
    refetchInterval: POLL_MS,
    retry: false,
  });
  // A run started from this page shows its figures in the mission card on the right; this card then names the target only.
  const streaming = useStreamLive(id);
  const nativeRun = useQuery({ queryKey: NATIVE_IMAGING_KEY(id), queryFn: () => getNativeImaging(id), refetchInterval: q => (streaming ? STREAM_SAFETY_POLL_MS : q.state.data?.running ? 2000 : 5000), retry: false });
  const figuresElsewhere = nativeRun.data?.running === true;
  const now = target.data;
  const objectId = now?.objectId ?? null;
  const info = useQuery({
    queryKey: ['catalog-object-info', objectId],
    queryFn: () => getCatalogObjectInfo(objectId ?? ''),
    enabled: objectId !== null,
    staleTime: 10 * 60_000,
    retry: false,
  });

  // How the run is going beyond the frame count. A hook, so it sits before the early returns below; empty unless frames are being made.
  const runFigures = useRunFigures({
    active: now?.imaging === true || figuresElsewhere,
    objectId,
    telemetry,
    fallback: nativeRun.data?.stack ? { stacked: nativeRun.data.stack.stacked, dropped: nativeRun.data.stack.dropped } : null,
    timeZone,
  });

  // The wide camera on Star Trails: the sky, not the catalog object the mount happens to point at.
  if (now?.wide) {
    return (
      <section aria-label={t('telescopeControl.target.title')} className={`rounded-2xl border p-2.5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <h2 className="truncate font-display text-base font-semibold leading-tight">{t(now.wide.kind === 'startrails' ? 'telescopeControl.target.starTrails' : 'telescopeControl.target.wideCamera')}</h2>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-emerald-500">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
            {t('telescopeControl.target.wideCapturing')}
          </span>
        </div>
        <p className="mt-0.5 text-xs opacity-70">
          {now.wide.kind === 'startrails'
            ? t('telescopeControl.target.wideFact', { time: now.wide.elapsedS === null ? '' : formatDuration(now.wide.elapsedS) }).replace(/\s·\s*$/, '')
            : now.wide.elapsedS === null ? '' : formatDuration(now.wide.elapsedS)}
        </p>
      </section>
    );
  }

  // The Moon, the Sun or a planet: its own name, not the catalog object nearest where the mount points.
  if (now?.solar) {
    return (
      <section aria-label={t('telescopeControl.target.title')} className={`rounded-2xl border p-2.5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
          <h2 className="truncate font-display text-base font-semibold leading-tight">{now.solar.name}</h2>
          <span className="inline-flex items-center gap-1.5 rounded-full bg-emerald-500/15 px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide text-emerald-500">
            <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />
            {t('telescopeControl.liveStack.state.live')}
          </span>
        </div>
      </section>
    );
  }

  const hasTarget = Boolean(now?.source && objectId);
  if (!hasTarget) return null;

  const details = info.data;
  const designation = now?.targetName ?? objectId ?? '';
  const name = details?.name && details.name.replace(/\s+/g, '') !== designation.replace(/\s+/g, '') ? details.name : designation;
  const facts = [details?.type, details?.constellation && details.constellation !== 'Unknown' ? details.constellation : null,
    details?.magnitude != null ? t('telescopeControl.target.magnitude', { value: details.magnitude }) : null, details?.size]
    .filter((v): v is string => Boolean(v));
  const session = now?.imaging ? now.session : null;
  const live = session !== null;
  // A few words on the line; the full sentence, naming what it is measured from, in the tooltip.
  const distance = now?.offsetArcmin != null ? `${now.offsetArcmin.toFixed(1)}′` : null;
  const offset = distance ? t('telescopeControl.target.offsetShort', { distance }) : null;
  const offsetHint = distance ? t('telescopeControl.target.offset', { distance, name }) : null;

  const stats: { label: string; value: string; tone?: string; hint?: string; bar?: number }[] = [];
  if (session && !figuresElsewhere) {
    stats.push({ label: t('telescopeControl.target.frames'), value: String(session.frames) });
    stats.push({ label: t('telescopeControl.target.integration'), value: formatDuration(session.integrationS) });
    if (session.exposureS !== null) stats.push({ label: t('telescopeControl.target.exposure'), value: `${session.exposureS} s` });
    stats.push({ label: t('telescopeControl.target.lastFrame'), value: clock(new Date(session.lastFrameAt)) });
  }

  stats.push(...runFigures);

  return (
    <section aria-label={t('telescopeControl.target.title')} className={`rounded-2xl border p-2.5 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'}`}>
      <div className="flex items-center gap-3">
        {details?.imageUrl && (
          <img
            src={details.imageUrl}
            alt=""
            loading="lazy"
            className="h-10 w-10 shrink-0 rounded-lg object-cover"
            onError={e => { e.currentTarget.style.display = 'none'; }}
          />
        )}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <h2 className="truncate font-display text-base font-semibold leading-tight">{name}</h2>
            {name !== designation && <span className="text-sm opacity-60">{designation}</span>}
            {objectId && (
              <Tip text={t('telescopeControl.target.aboutObject', { name })} describe={false} className="-m-1 inline-flex shrink-0">
                <button
                  type="button"
                  onClick={() => setInfoOpen(true)}
                  aria-label={t('telescopeControl.target.aboutObject', { name })}
                  className={`inline-flex items-center rounded-full p-1 transition hover:text-accent-500 focus-visible:outline-2 focus-visible:outline-accent-500 ${isDark ? 'text-slate-400' : 'text-slate-500'}`}
                >
                  <Info className="h-4 w-4" aria-hidden="true" />
                </button>
              </Tip>
            )}
            <Tip text={live ? null : t('telescopeControl.target.pointingHint')} className="inline-flex">
              <span className={`inline-flex items-center gap-1.5 rounded-full px-2 py-0.5 text-[0.6875rem] font-semibold uppercase tracking-wide ${
                live ? 'bg-emerald-500/15 text-emerald-500' : isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-600'
              }`}>
                {live && <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-500" aria-hidden="true" />}
                {live ? t('telescopeControl.target.imagingNow') : now?.aimUnconfirmed ? t('telescopeControl.target.aimUnconfirmed') : t('telescopeControl.target.pointingAt')}
              </span>
            </Tip>
          </div>
          {(facts.length > 0 || offset) && (
            <p className="mt-0.5 flex min-w-0 items-baseline text-xs opacity-70">
              <span className="min-w-0 truncate">{facts.join(' · ')}</span>
              {offset && (
                <>
                  {facts.length > 0 && <span className="shrink-0">&nbsp;·&nbsp;</span>}
                  <Tip text={offsetHint} focusable className="inline-flex shrink-0 cursor-help items-center gap-1">{offset}<Info className="h-3 w-3 opacity-60" aria-hidden="true" /></Tip>
                </>
              )}
            </p>
          )}
          {now?.shareState === 'unavailable' && (
            <p role="status" className="mt-0.5 text-xs text-amber-500">{t('telescopeControl.target.shareUnavailable')}</p>
          )}
        </div>
      </div>
      {stats.length > 0 && (
        <dl className={`mt-2 grid grid-cols-2 gap-x-3 gap-y-1.5 border-t pt-2 sm:grid-cols-[repeat(auto-fit,minmax(5rem,1fr))] ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
          {stats.map(({ label, value, tone, hint, bar }) => (
            <div key={label} className="min-w-0">
              <dt className="text-[0.625rem] font-medium leading-tight opacity-60">{label}</dt>
              <dd className={`font-display text-base font-semibold leading-tight tabular-nums ${tone ?? ''}`}>
                <Tip text={hint ?? null} focusable={hint !== undefined} className="inline-flex">{value}</Tip>
              </dd>
              {bar !== undefined && (
                <div className={`mt-1 h-1 overflow-hidden rounded-full ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} aria-hidden="true">
                  <div className="h-full rounded-full bg-accent-500" style={{ width: `${Math.round(bar * 100)}%` }} />
                </div>
              )}
            </div>
          ))}
        </dl>
      )}
      {infoOpen && objectId && <NowImagingInfoModal isDark={isDark} objectId={objectId} onClose={() => setInfoOpen(false)} />}
    </section>
  );
}
