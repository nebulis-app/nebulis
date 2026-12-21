/**
 * What the DWARFLAB app writes over its live view, on the same corners of Nebulis's live view: top right the resolution and the
 * shooting mode; bottom left the exposure, gain and filter of the camera on show; bottom centre what the DWARF is doing
 * (calibrating, going to a target, tracking, shooting n of m); bottom right the mount mode, temperature, battery, free space and
 * the time. Read only; nothing shows until the DWARF answers. The status is asked every 2 s by useDwarfLiveStatus.
 * Server side: server/lib/dwarfSchedule/liveStatus.ts (GET /planned-sessions/dwarf-live-status).
 */
import { useEffect, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Aperture, BatteryCharging, BatteryMedium, HardDrive, Loader2, SunDim, Thermometer } from 'lucide-react';
import { fetchDwarfLiveStatus, type DwarfCamera, type DwarfLiveStatus } from '../../lib/api/plannedSessions';

const ASK_EVERY_MS = 2_000;

/** The DWARF's live status, asked every 2 s while the page is in view; null until it answers. Shared by the overlay and the controls. */
export function useDwarfLiveStatus(telescopeId: string, visible: boolean): DwarfLiveStatus | null {
  const [status, setStatus] = useState<DwarfLiveStatus | null>(null);
  useEffect(() => {
    if (!visible) return;
    const abort = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    const ask = async () => {
      try {
        const next = await fetchDwarfLiveStatus(telescopeId, abort.signal);
        if (!abort.signal.aborted) setStatus(next);
      } catch {
        if (!abort.signal.aborted) setStatus(null);
      }
      if (!abort.signal.aborted) timer = setTimeout(() => void ask(), ASK_EVERY_MS);
    };
    void ask();
    return () => { abort.abort(); if (timer) clearTimeout(timer); };
  }, [telescopeId, visible]);
  return status;
}

interface Props {
  status: DwarfLiveStatus | null;
  camera: DwarfCamera;
}

function Chip({ children, className = '' }: { children: ReactNode; className?: string }) {
  return (
    <span className={`inline-flex items-center gap-1 rounded-md bg-black/45 px-1.5 py-0.5 text-[11px] font-medium leading-tight text-slate-100 sm:text-xs ${className}`}>
      {children}
    </span>
  );
}

export function DwarfLiveOverlay({ status, camera }: Props) {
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
          {status.mode && <Chip>{t('dwarfLive.deepSky')}</Chip>}
        </div>
      )}
      <div className="absolute bottom-2 left-2 flex flex-wrap gap-1">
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
      {activityText && (
        <div className="absolute inset-x-0 bottom-9 flex justify-center sm:bottom-2">
          <Chip className="!bg-black/65 !px-2.5 !py-1">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden />
            <span role="status">{activityText}</span>
          </Chip>
        </div>
      )}
      <div className="absolute bottom-2 right-2 flex flex-wrap justify-end gap-1">
        {status.mount && <Chip>{status.mount === 'eq' ? 'EQ' : 'Alt-Az'}</Chip>}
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
