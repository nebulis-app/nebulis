/** The scope's vital signs: power and thermal, the network link, storage, and whether its clock and position agree with Nebulis. One tile each, the figure that matters first and the detail under it. */
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Gauge, Loader2, Trash2 } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { Fact, LevelIcon, Meter, Trend } from './parts';
import { buttonClasses } from '../styles';
import { DASH, formatTemp, show, signalQuality, toTempUnit } from './helpers';
import { useTempUnit } from '../../../hooks/useTempUnit';
import { formatNumber, formatClock } from '../../../lib/formatLocale';
import { freeGb, separationDegrees, THRESHOLDS, type CheckLevel } from '../../../lib/scopeReadiness';
import { TELEMETRY_POLL_MS, type TelemetrySample } from '../../../hooks/useScopeTelemetry';
import { sendScopeLocation, syncScopeClock, type ScopeTelemetry } from '../../../lib/api/seestarScope';

interface Props {
  isDark: boolean;
  id: string;
  telemetry: ScopeTelemetry;
  history: TelemetrySample[];
  /** The observing site Nebulis is using, to compare with the scope's own idea of where it is. */
  site: { name: string; latitude: number | null; longitude: number | null } | null;
  /** Opens the sub-frame cleanup window. Left out for people who may not delete from the telescope. */
  onFreeUpSpace?: () => void;
}

const RANK: Record<CheckLevel, number> = { ok: 0, info: 1, warn: 2, fail: 3 };

/** The worst of several levels, so a tile with two readings shows the one that needs a look. Null when none is known. */
function worst(...levels: Array<CheckLevel | null>): CheckLevel | null {
  return levels.reduce<CheckLevel | null>((acc, level) => (level === null ? acc : acc === null || RANK[level] > RANK[acc] ? level : acc), null);
}

/**
 * One vital sign. The title names it and the mark says whether it is fine, the figure under it is the thing to read, the rows hold the
 * rest, and the trend sits at the bottom so the four tiles line up whatever each one holds.
 */
function Tile({ isDark, title, level, headline, sub, children, footer }: { isDark: boolean; title: string; level: CheckLevel | null; headline: ReactNode; sub?: ReactNode; children?: ReactNode; footer?: ReactNode }) {
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <div className={`flex h-full min-w-0 flex-col gap-3 rounded-xl border p-4 ${isDark ? 'border-slate-800 bg-slate-950/40' : 'border-slate-200 bg-slate-50'}`}>
      <div className="flex items-center justify-between gap-2">
        <h3 className={`font-display text-[0.8125rem] font-semibold ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>{title}</h3>
        {level && <LevelIcon level={level} />}
      </div>
      <div className="min-w-0">
        <p className="font-display truncate text-2xl font-semibold leading-none tabular-nums">{headline}</p>
        {sub && <p className={`mt-1.5 truncate text-xs ${muted}`}>{sub}</p>}
      </div>
      {children}
      {footer && <div className="mt-auto space-y-2 pt-1">{footer}</div>}
    </div>
  );
}

export function SystemPanel({ isDark, id, telemetry, history, site, onFreeUpSpace }: Props) {
  const { t } = useTranslation('settings');
  const unit = useTempUnit();
  const o = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.system.${key}`, options);
  const { power, network, storage, clock, location } = telemetry;
  const queryClient = useQueryClient();
  const syncClock = useMutation({
    mutationFn: () => syncScopeClock(id),
    onSuccess: next => queryClient.setQueryData(['seestar-telemetry', id], next),
  });
  const sendLocation = useMutation({
    mutationFn: () => sendScopeLocation(id),
    onSuccess: next => queryClient.setQueryData(['seestar-telemetry', id], next),
  });
  const siteHasPosition = site?.latitude != null && site.longitude != null;
  const minutes = Math.max(1, Math.round((history.length * TELEMETRY_POLL_MS) / 60_000));
  const signal = network.signalDbm === null ? null : signalQuality(network.signalDbm);
  const gb = (mb: number | null) => (mb === null ? DASH : `${formatNumber(mb / 1024, { maximumFractionDigits: 1 })} GB`);
  const degrees = (n: number) => `${formatNumber(n, { minimumFractionDigits: 4, maximumFractionDigits: 4 })}°`;
  const drift = clock.driftSeconds;
  const apart = location.latitude !== null && location.longitude !== null && site?.latitude != null && site.longitude != null
    ? separationDegrees({ latitude: location.latitude, longitude: location.longitude }, { latitude: site.latitude, longitude: site.longitude })
    : null;

  // The fix buttons only matter when the row above them is off, or when it cannot be told.
  const clockOff = drift === null || Math.abs(drift) > THRESHOLDS.clockWarnSeconds;
  const locationOff = apart === null || apart > THRESHOLDS.siteWarnDegrees;

  // The same limits the readiness board uses, so a mark here never disagrees with it.
  const batteryLevel: CheckLevel | null = power.batteryPercent === null ? null
    : power.charging === true || power.batteryPercent >= THRESHOLDS.batteryWarnPercent ? 'ok'
      : power.batteryPercent >= THRESHOLDS.batteryFailPercent ? 'warn' : 'fail';
  const heatLevel: CheckLevel | null = power.cpuTempC === null ? null : power.cpuTempC > THRESHOLDS.cpuWarnC ? 'warn' : 'ok';
  const dbm = network.signalDbm;
  const signalLevel: CheckLevel | null = dbm === null ? null : dbm >= THRESHOLDS.wifiWarnDbm ? 'ok' : dbm >= THRESHOLDS.wifiFailDbm ? 'warn' : 'fail';
  const free = freeGb(telemetry);
  const storageLevel: CheckLevel | null = free === null ? null : free >= THRESHOLDS.storageWarnGb ? 'ok' : free >= THRESHOLDS.storageFailGb ? 'warn' : 'fail';
  const clockLevel: CheckLevel = drift === null ? 'info' : Math.abs(drift) > THRESHOLDS.clockFailSeconds ? 'fail' : Math.abs(drift) > THRESHOLDS.clockWarnSeconds ? 'warn' : 'ok';
  const siteLevel: CheckLevel = apart === null ? 'info' : apart > THRESHOLDS.siteWarnDegrees ? 'warn' : 'ok';

  const primary = storage.volumes.find(v => v.name === storage.current) ?? storage.volumes[0] ?? null;
  const otherVolumes = storage.volumes.filter(v => v !== primary);
  const storageTone = (percent: number) => (percent >= 90 ? 'fail' : percent >= 75 ? 'warn' : 'accent');
  const driftText = drift === null ? DASH : Math.abs(drift) <= THRESHOLDS.clockWarnSeconds ? o('inSync') : o('off', { seconds: Math.abs(drift) });
  const siteText = apart === null || !site ? DASH
    : apart <= THRESHOLDS.siteWarnDegrees ? o('matchesSite', { site: site.name })
      : o('apartFromSite', { degrees: formatNumber(apart, { maximumFractionDigits: 1 }), site: site.name });

  return (
    <SessionPanel title={o('title')} icon={Gauge} aside={history.length > 1 ? <span className="text-xs opacity-60">{o('window', { minutes })}</span> : undefined}>
      <div className="grid items-stretch gap-3 sm:grid-cols-2 xl:grid-cols-4">
        <Tile
          isDark={isDark}
          title={o('power')}
          level={worst(batteryLevel, heatLevel)}
          headline={show(power.batteryPercent, n => `${Math.round(n)}%`)}
          sub={[o('battery'), power.chargerStatus].filter(Boolean).join(' · ')}
          footer={(
            <>
              <Trend isDark={isDark} values={history.map(h => h.battery)} min={0} max={100} unit="%" label={o('batteryTrend')} caption={o('battery')} hideWhenFlat />
              <Trend isDark={isDark} values={history.map(h => (h.cpuTemp === null ? null : toTempUnit(h.cpuTemp, unit)))} unit={unit === 'fahrenheit' ? '°F' : '°C'} label={o('tempTrend')} caption={o('cpuTemp')} />
            </>
          )}
        >
          <dl className="space-y-1.5">
            <Fact isDark={isDark} label={o('cpuTemp')}>{show(power.cpuTempC, n => formatTemp(n, unit, 1))}</Fact>
            <Fact isDark={isDark} label={o('batteryTemp')}>
              {show(power.batteryTempC, n => formatTemp(n, unit, 1))}
              {power.batteryTempState && <span className="ml-2 text-xs opacity-60">{power.batteryTempState}</span>}
            </Fact>
          </dl>
        </Tile>

        <Tile
          isDark={isDark}
          title={o('network')}
          level={signalLevel}
          headline={signal ? t(`telescopeControl.ops.signal.${signal.quality}`) : DASH}
          sub={network.band ? t('telescopeControl.ops.strip.band', { band: network.band }) : undefined}
          footer={<Trend isDark={isDark} values={history.map(h => h.signal)} unit=" dBm" label={o('signalTrend')} caption={o('signal')} hideWhenFlat />}
        >
          <dl className="space-y-1.5">
            <Fact isDark={isDark} label={o('signal')}>{show(dbm, n => `${Math.round(n)} dBm`)}</Fact>
          </dl>
        </Tile>

        <Tile
          isDark={isDark}
          title={o('storage')}
          level={storageLevel}
          headline={primary ? gb(primary.freeMb) : DASH}
          sub={primary ? `${o('freeOf', { total: gb(primary.totalMb) })} · ${primary.name}` : undefined}
          footer={storage.usbConnected === true || (onFreeUpSpace && primary) ? (
            <>
              {storage.usbConnected === true && <p className="text-xs opacity-70">{o('usb')}</p>}
              {onFreeUpSpace && primary && (
                <button type="button" title={t('telescopeControl.ops.cleanup.buttonTip')} className={`${buttonClasses(isDark)} w-full !py-1 !text-xs`} onClick={onFreeUpSpace}>
                  <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {t('telescopeControl.ops.cleanup.button')}
                </button>
              )}
            </>
          ) : undefined}
        >
          {primary && (
            <div className="space-y-1.5">
              {primary.usedPercent !== null && <Meter isDark={isDark} value={primary.usedPercent} max={100} label={primary.name} tone={storageTone(primary.usedPercent)} />}
              <p className="text-xs opacity-60">{[primary.state, primary.usedPercent === null ? null : o('used', { percent: Math.round(primary.usedPercent) }), primary.name === storage.current ? o('savingHere') : null].filter(Boolean).join(' · ')}</p>
            </div>
          )}
          {otherVolumes.length > 0 && (
            <dl className="space-y-1.5">
              {otherVolumes.map(v => (
                <Fact key={v.name} isDark={isDark} label={v.name}>
                  {gb(v.freeMb)}
                  <span className="opacity-60">{` ${o('freeOf', { total: gb(v.totalMb) })}`}</span>
                </Fact>
              ))}
            </dl>
          )}
        </Tile>

        <Tile
          isDark={isDark}
          title={o('clock')}
          level={worst(clockLevel, siteLevel)}
          headline={driftText}
          sub={clock.timeZone ?? undefined}
          footer={(clockOff || locationOff || syncClock.isSuccess || sendLocation.isSuccess || syncClock.error || sendLocation.error) ? (
            <>
              {clockOff && (
                <button type="button" disabled={syncClock.isPending} className={`${buttonClasses(isDark)} w-full !py-1 !text-xs`} onClick={() => syncClock.mutate()}>
                  {syncClock.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {syncClock.isPending ? o('syncingClock') : o('syncClock')}
                </button>
              )}
              {locationOff && (
                <button type="button" disabled={sendLocation.isPending || !siteHasPosition} className={`${buttonClasses(isDark)} w-full !py-1 !text-xs`} onClick={() => sendLocation.mutate()}>
                  {sendLocation.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
                  {sendLocation.isPending ? o('sendingLocation') : o('sendLocation')}
                </button>
              )}
              {syncClock.isSuccess && <p role="status" className="text-xs text-emerald-500">{o('clockSynced')}</p>}
              {syncClock.error instanceof Error && <p role="alert" className="text-xs text-red-500">{syncClock.error.message}</p>}
              {sendLocation.isSuccess && <p role="status" className="text-xs text-emerald-500">{o('locationSent')}</p>}
              {sendLocation.error instanceof Error && <p role="alert" className="text-xs text-red-500">{sendLocation.error.message}</p>}
            </>
          ) : undefined}
        >
          <dl className="space-y-1.5">
            <Fact isDark={isDark} label={o('scopeTime')}>{clock.iso ? formatClock(new Date(clock.iso), clock.timeZone ?? undefined) : DASH}</Fact>
            <Fact isDark={isDark} label={o('position')}>
              {location.latitude === null || location.longitude === null ? DASH : `${degrees(location.latitude)} ${degrees(location.longitude)}`}
            </Fact>
          </dl>
          {/* A verdict, not a figure: a line of its own so a long site name wraps under its mark instead of squeezing a label. */}
          {siteText === DASH ? (
            <dl><Fact isDark={isDark} label={o('site')}>{DASH}</Fact></dl>
          ) : (
            <p className="flex items-start gap-1.5 text-sm">
              <LevelIcon level={siteLevel} className="mt-0.5 h-3.5 w-3.5" />
              <span>{siteText}</span>
            </p>
          )}
        </Tile>
      </div>
    </SessionPanel>
  );
}
