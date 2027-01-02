/**
 * The Home "Control" widget: what each Seestar is doing right now. It reads the same queries the Control page makes (same keys, so the
 * two share a cache), polled gently because Home has no live stream. With no Seestar set up it says so and links to Settings; with one
 * that is off it shows it as offline. The live picture stays on the Control page.
 */
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import type { HomeData } from './useHomeData';
import type { WidgetSize } from './homeWidgets';
import { LoadError } from './LoadError';
import { StatGrid, type Stat } from './StatGrid';
import { formatBytesCompact } from '../../lib/utils';
import { getDewHeater, getNativeImaging, getSeestarTarget } from '../../lib/api/seestarControl';
import { getScopeTelemetry } from '../../lib/api/seestarScope';
import { isSeestarKind } from '../../lib/telescopePresets';
import { formatDuration } from '../../lib/captureMetrics';
import { NATIVE_IMAGING_KEY } from '../telescopeControl/ops/helpers';
import { DEW_HEATER_KEY } from '../telescopeControl/DewHeaterStatus';

const POLL_MS = 10_000;

function ScopeCard({ id, name, color, isAdmin, size }: { id: string; name: string; color: string; isAdmin: boolean; size: WidgetSize }) {
  const { t } = useTranslation('home');
  const target = useQuery({ queryKey: ['seestar-target', id], queryFn: () => getSeestarTarget(id), refetchInterval: POLL_MS, retry: false });
  const native = useQuery({ queryKey: NATIVE_IMAGING_KEY(id), queryFn: () => getNativeImaging(id), refetchInterval: POLL_MS, retry: false });
  const dew = useQuery({ queryKey: DEW_HEATER_KEY(id), queryFn: () => getDewHeater(id), refetchInterval: POLL_MS, retry: false });
  // Battery comes from the telescope's own report, which only admins may read.
  const telemetry = useQuery({ queryKey: ['home-scope-telemetry', id], queryFn: () => getScopeTelemetry(id), refetchInterval: 30_000, staleTime: 25_000, retry: false, enabled: isAdmin });

  const now = target.data;
  const run = native.data;
  const imaging = now?.imaging === true || run?.running === true;
  const stalled = imaging && Boolean(now?.stalled);
  const session = now?.session ?? null;
  const subject = now?.solar?.name ?? (now?.wide ? t(now.wide.kind === 'startrails' ? 'widgets.control.starTrails' : 'widgets.control.wide') : null) ?? run?.target ?? now?.targetName ?? now?.objectId ?? null;

  const stats: Stat[] = [];
  if (imaging) {
    if (session) stats.push({ label: t('widgets.control.integration'), value: formatDuration(session.integrationS) });
    const stacked = run?.stack?.stacked ?? telemetry.data?.activity.stack?.stackedFrames ?? session?.frames ?? null;
    const dropped = run?.stack?.dropped ?? telemetry.data?.activity.stack?.droppedFrames ?? null;
    if (stacked !== null) stats.push({ label: t('widgets.control.frames'), value: dropped ? t('widgets.control.framesDropped', { stacked, dropped }) : String(stacked) });
    if (session?.filter) stats.push({ label: t('widgets.control.filter'), value: session.filter });
    else if (session?.exposureS) stats.push({ label: t('widgets.control.exposure'), value: `${session.exposureS}s` });
  }
  const heater = dew.data;
  if (heater && (heater.enabled || heater.heaterOn !== null)) {
    stats.push({
      label: t('widgets.control.dewHeater'),
      value: heater.heaterOn ? (heater.powerPercent !== null ? t('widgets.control.dewOnPower', { power: heater.powerPercent }) : t('widgets.control.dewOn')) : t('widgets.control.dewOff'),
      tone: heater.warning ? 'text-accent-400' : undefined,
    });
  }
  const power = telemetry.data?.power;
  if (power?.batteryPercent != null) {
    stats.push({
      label: t('widgets.control.battery'),
      value: power.charging ? t('widgets.control.batteryCharging', { percent: power.batteryPercent }) : `${power.batteryPercent}%`,
      tone: !power.charging && power.batteryPercent <= 20 ? 'text-accent-400' : undefined,
    });
  }

  const volumes = telemetry.data?.storage?.volumes ?? [];
  const volume = volumes.find(v => v.name === telemetry.data?.storage?.current) ?? volumes[0];
  if (volume?.freeMb != null) {
    stats.push({ label: t('widgets.health.storage'), value: t('widgets.health.free', { size: formatBytesCompact(volume.freeMb * 1_000_000) }), tone: (volume.usedPercent ?? 0) >= 90 ? 'text-accent-400' : undefined });
  }

  const loading = target.isPending && native.isPending;
  const state = stalled ? 'stalled' : imaging ? 'imaging' : 'idle';
  const wide = size.w >= 4;
  const shown = stats.slice(0, wide ? 4 : 2 * (size.h >= 3 ? 3 : 2));

  return (
    <Link to={`/control/${encodeURIComponent(id)}`} className="flex h-full min-w-0 flex-col justify-center gap-1.5">
      <span className="flex items-center gap-2">
        <span className={`h-2 w-2 shrink-0 rounded-full ${state === 'imaging' ? 'animate-pulse bg-emerald-400' : state === 'stalled' ? 'bg-accent-400' : 'bg-slate-500'}`} aria-hidden="true" />
        <span className="min-w-0 truncate text-[0.6875rem] font-semibold text-slate-200">{name}</span>
        <span className={`ml-auto shrink-0 text-[0.6875rem] font-semibold uppercase tracking-wide ${state === 'imaging' ? 'text-emerald-400' : state === 'stalled' ? 'text-accent-400' : 'text-slate-400'}`}>
          {t(`widgets.control.${state}`)}
        </span>
      </span>
      {loading ? (
        <span className="h-4 w-1/2 animate-pulse rounded-full bg-slate-800" aria-hidden="true" />
      ) : (
        <span className="truncate font-display text-base font-semibold leading-tight text-slate-100" style={{ borderLeft: `2px solid ${color}`, paddingLeft: 8 }}>
          {imaging && subject ? subject : t('widgets.control.notImaging')}
        </span>
      )}
      <StatGrid stats={shown} columns={wide ? 4 : 2} />
    </Link>
  );
}

export function ControlWidget({ data, size }: { data: HomeData; size: WidgetSize }) {
  const { t } = useTranslation('home');
  if (data.failed.telescopes) return <LoadError onRetry={data.retryFailed} />;
  const scopes = data.telescopes.filter(s => isSeestarKind(s.kind) && s.configured);
  if (scopes.length === 0) {
    return <div className="flex h-full flex-col items-start justify-center gap-2 text-[0.6875rem] leading-relaxed text-slate-500">
      <span>{t('widgets.control.none')}</span>
      <Link to="/settings?tab=hardware" className="font-medium text-accent-500 hover:text-accent-400">{t('widgets.control.add')}</Link>
    </div>;
  }
  // Two telescopes side by side on a wide tile, the ones that are on first; otherwise one.
  const shown = [...scopes.filter(s => s.online), ...scopes.filter(s => !s.online)].slice(0, size.w >= 6 ? 2 : 1);
  const cardSize = shown.length > 1 ? { ...size, w: Math.floor(size.w / 2) } : size;
  return (
    <div className={`grid h-full gap-4 ${shown.length > 1 ? 'grid-cols-2' : ''}`}>
      {shown.map(s => s.online
        ? <ScopeCard key={s.id} id={s.id} name={s.name} color={s.color} isAdmin={data.isAdmin} size={cardSize} />
        : (
          <Link key={s.id} to={`/control/${encodeURIComponent(s.id)}`} className="flex h-full min-w-0 flex-col justify-center gap-1">
            <span className="flex items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-full bg-slate-600" aria-hidden="true" /><span className="truncate text-[0.6875rem] font-semibold text-slate-300">{s.name}</span></span>
            <span className="text-[0.6875rem] text-slate-500">{t('widgets.control.offline')}</span>
          </Link>
        ))}
    </div>
  );
}
