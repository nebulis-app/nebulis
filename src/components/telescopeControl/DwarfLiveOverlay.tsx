/**
 * What the DWARFLAB app writes over its live view, on the same corners of Nebulis's live view: top right the resolution and the
 * shooting mode; bottom left (top left on a phone, where the bottom row has no room) the exposure, gain and filter of the camera on show; bottom centre what the DWARF is doing
 * (calibrating, going to a target, tracking); top centre, in red, the frames taken and stacked while it shoots; bottom right the mount mode, temperature, battery, free space and
 * the time. Read only; nothing shows until the DWARF answers. The status comes from useDwarfLiveStatus.
 * Server side: server/lib/dwarfSchedule/liveStatus.ts (GET /planned-sessions/dwarf-live-status).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Aperture, BatteryCharging, BatteryMedium, Copy, HardDrive, Layers, Loader2, SunDim, Thermometer } from 'lucide-react';
import type { DwarfCamera, DwarfLiveStatus, DwarfModeName } from '../../lib/api/plannedSessions';

/** The API's mode names as the keys of their texts. */
const MODE_KEYS: Record<DwarfModeName, string> = {
  'general': 'general', 'deep-sky': 'deepSky', 'solar-system': 'solarSystem', 'milky-way': 'milkyWay', 'star-trails': 'starTrails', 'auto-capture': 'autoCapture', 'panorama': 'panorama',
};

interface Props {
  status: DwarfLiveStatus | null;
  camera: DwarfCamera;
  /** Whether the other camera shows small in the top left corner (the chips then sit under it on a phone). */
  miniOn?: boolean;
}

function Chip({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-lg bg-black/45 px-1.5 py-0.5 text-[11px] font-medium leading-tight text-slate-100 sm:text-xs ${className}`}>
      {children}
    </span>
  );
}

export function DwarfLiveOverlay({ status, camera, miniOn = true }: Props) {
  const { t } = useTranslation('planner');
  const [now, setNow] = useState(() => new Date());
  useEffect(() => {
    const timer = setInterval(() => setNow(new Date()), 15_000);
    return () => clearInterval(timer);
  }, []);

  if (!status?.connected) return null;
  const settings = status.cameras[camera];
  const activity = status.activity;
  const time = now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

  let activityText: string | null = null;
  if (activity) {
    const target = activity.target ?? '';
    if (activity.state === 'solving') activityText = t('dwarfLive.activity.solving');
    else if (activity.state === 'stopping') activityText = t('dwarfLive.activity.stopping');
    else if (activity.kind === 'shooting' && activity.frames) {
      activityText = t('dwarfLive.activity.shootingFrames', { done: activity.frames.done, total: activity.frames.total, stacked: activity.frames.stacked });
    } else activityText = t(`dwarfLive.activity.${activity.kind}`, { target });
  }

  return (
    <div className="pointer-events-none absolute inset-0 p-2" aria-label={t('dwarfLive.statusLabel')} role="group">
      {(settings.resolution || status.mode) && (
        <div className="absolute right-2 top-2 flex gap-1">
          {settings.resolution && <Chip>{settings.resolution}</Chip>}
          {status.mode && <Chip>{t(`dwarfLive.modes.${MODE_KEYS[status.mode]}`)}</Chip>}
        </div>
      )}
      {/* On a phone these sit under the other camera's small picture (30 % wide, so 30 % of the height too); wider, bottom left. */}
      <div className={`absolute left-2 flex flex-wrap gap-1 sm:bottom-2 sm:top-auto ${miniOn ? 'top-[calc(30%+1rem)]' : 'top-2'}`}>
        {settings.exposure !== null && (
          <Chip>
            <Aperture className="h-3 w-3" aria-hidden />
            <span className="sr-only">{t('dwarfLive.exposure')}</span>
            {settings.exposureAuto ? t('dwarfLive.auto') : settings.exposure}
          </Chip>
        )}
        {settings.gain !== null && (
          <Chip>
            <SunDim className="h-3 w-3" aria-hidden />
            <span className="sr-only">{t('dwarfLive.gain')}</span>
            {settings.gainAuto ? t('dwarfLive.auto') : settings.gain}
          </Chip>
        )}
        {settings.filter && <Chip>{settings.filter}</Chip>}
      </div>
      {activityText && activity?.kind === 'shooting' && (
        // On a phone it goes one row down: the top row has no room for it.
        <div className="absolute inset-x-0 top-10 flex justify-center sm:top-2">
          <Chip className="!rounded-full !bg-red-600/90 !px-3 !py-1 !text-white">
            {activity.frames && activity.state === 'running' ? (
              <>
                <span role="status" className="sr-only">{activityText}</span>
                <Layers className="h-3.5 w-3.5" aria-hidden />
                <span aria-hidden className="tabular-nums">{activity.frames.done}/{activity.frames.total}</span>
                <Copy className="ml-1.5 h-3.5 w-3.5" aria-hidden />
                <span aria-hidden className="tabular-nums">{activity.frames.stacked}</span>
              </>
            ) : (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
                <span role="status">{activityText}</span>
              </>
            )}
          </Chip>
        </div>
      )}
      {activityText && activity?.kind !== 'shooting' && (
        <div className="absolute inset-x-0 bottom-9 flex justify-center lg:bottom-2">
          <Chip className="!bg-black/65 !px-2.5 !py-1">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            <span role="status">{activityText}</span>
          </Chip>
        </div>
      )}
      <div className="absolute bottom-2 right-2 flex flex-wrap justify-end gap-1">
        {status.mount && <Chip>{t(`dwarfLive.mount.${status.mount}`)}</Chip>}
        {status.temperatureC !== null && (
          <Chip><Thermometer className="h-3 w-3" aria-hidden />{status.temperatureC} °C</Chip>
        )}
        {status.batteryPercent !== null && (
          <Chip>
            {status.charging ? <BatteryCharging className="h-3 w-3" aria-hidden /> : <BatteryMedium className="h-3 w-3" aria-hidden />}
            <span className="sr-only">{t('dwarfLive.battery')}</span>
            {status.batteryPercent} %
          </Chip>
        )}
        {status.storage && (
          <Chip><HardDrive className="h-3 w-3" aria-hidden /><span className="sr-only">{t('dwarfLive.storage')}</span>{status.storage.freeGb} GB</Chip>
        )}
        <Chip>{time}</Chip>
      </div>
    </div>
  );
}
