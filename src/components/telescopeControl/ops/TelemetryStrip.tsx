/**
 * The telescope's own gauges: battery, temperature, Wi-Fi, storage and the verdict from the readiness checks, which opens the full list. One
 * figure each, with the detail in a tooltip. How each has trended is on the Instruments tab. `row` is the status card's row; `rail` is a
 * narrow column at the foot of the tool rail beside the picture, where the gauges stay in view however the page is scrolled.
 */
import { useTranslation } from 'react-i18next';
import { Battery, BatteryCharging, Check, Eraser, HardDrive, Thermometer, Wifi } from 'lucide-react';
import { formatTemp, show, signalQuality } from './helpers';
import { useTempUnit } from '../../../hooks/useTempUnit';
import { formatNumber } from '../../../lib/formatLocale';
import { formatDuration } from '../../../lib/captureMetrics';
import { batteryMinutesLeft, freeGb, STORAGE_NOTICE_MINUTES, STORAGE_URGENT_MINUTES, type ReadinessCheck, type Verdict } from '../../../lib/scopeReadiness';
import type { ScopeTelemetry, StorageForecast } from '../../../lib/api/seestarScope';
import type { TelemetrySample } from '../../../hooks/useScopeTelemetry';
import { Tip } from '../../ui/Tip';
import { VitalTile } from '../VitalTile';
import { VITAL_CELL, VITAL_LABEL, buttonClasses } from '../styles';

interface Props {
  isDark: boolean;
  telemetry: ScopeTelemetry | null;
  history: TelemetrySample[];
  verdict: Verdict;
  issues: ReadinessCheck[];
  onOpenReadiness: () => void;
  /** Whether the full list of checks is open. */
  readinessOpen?: boolean;
  layout?: 'row' | 'rail';
  /** Opens the clean-up for the telescope's sub-frame folders. Left out when the person cannot delete. */
  onFreeUpSpace?: () => void;
  /** Minutes of imaging the storage has left; it leads the storage gauge when known. */
  storage?: StorageForecast | null;
}

const ICON = 'h-3 w-3 shrink-0';

function SignalBars({ bars, large = false }: { bars: number; large?: boolean }) {
  return (
    <svg viewBox="0 0 16 12" className={`${large ? 'h-4 w-[1.125rem]' : 'h-3 w-3.5'} shrink-0`} aria-hidden="true">
      {[0, 1, 2, 3].map(i => (
        <rect key={i} x={i * 4} y={12 - (i + 1) * 3} width="3" height={(i + 1) * 3} rx="0.6" fill="currentColor" opacity={i < bars ? 1 : 0.2} />
      ))}
    </svg>
  );
}

export function TelemetryStrip({ isDark, telemetry: t, history, verdict, issues, onOpenReadiness, readinessOpen, layout = 'row', onFreeUpSpace, storage = null }: Props) {
  const { t: tr } = useTranslation('settings');
  const unit = useTempUnit();
  const o = (key: string, options?: Record<string, unknown>) => tr(`telescopeControl.ops.${key}`, options);

  const percent = t?.power.batteryPercent ?? null;
  // The server's longer history wins; the page's own samples are the fallback for an older snapshot.
  const left = t ? (t.power.minutesLeft ?? batteryMinutesLeft(history, t.power.charging)) : null;
  const leftText = left === null ? null : o('strip.left', { time: formatDuration(left * 60) });
  const trendText = left === null || !t?.power.trendMinutes ? null : o('strip.trend', { minutes: t.power.trendMinutes });
  const powerText = t?.power.chargerStatus === 'Full' ? o('strip.full') : t?.power.charging ? tr('telescopeControl.scope.charging') : t ? o('strip.onBattery') : null;
  const dbm = t?.network.signalDbm ?? null;
  const signal = dbm === null ? null : signalQuality(dbm);
  const signalText = signal ? o(`signal.${signal.quality}`) : null;
  const bandText = t?.network.band ? o('strip.band', { band: t.network.band }) : null;
  const free = t ? freeGb(t) : null;
  const volume = t?.storage.volumes.find(v => v.name === t.storage.current) ?? t?.storage.volumes[0];
  const totalGb = volume?.totalMb == null ? null : volume.totalMb / 1024;
  const gb = (n: number) => formatNumber(n, { maximumFractionDigits: 1 });
  const verdictTone = verdict === 'ready' ? 'bg-emerald-500' : verdict === 'blocked' ? 'bg-red-500' : verdict === 'check' ? 'bg-amber-500' : 'bg-slate-400';
  const join = (parts: Array<string | null>) => parts.filter(Boolean).join(' · ') || null;
  // What matters about storage is how long imaging can go on, not the gigabytes: the minutes lead, the gigabytes are in the tooltip.
  const storageMinutes = storage?.minutesLeft ?? null;
  const storageTime = storageMinutes === null ? null : storageMinutes === 0 ? o('strip.storageNone') : formatDuration(storageMinutes * 60);
  const storageTone = storageMinutes === null ? '' : storageMinutes <= STORAGE_URGENT_MINUTES ? 'text-red-500' : storageMinutes <= STORAGE_NOTICE_MINUTES ? 'text-amber-500' : '';
  const storageTip = storage && storageMinutes !== null
    ? join([o('strip.storageLeftTip', { time: storageTime }), storage.mbPerMinute === null ? null : storage.basis === 'history' ? o('strip.storageRate', { rate: Math.round(storage.mbPerMinute), count: storage.sessions }) : o('strip.storageRateEstimate', { rate: Math.round(storage.mbPerMinute) })])
    : null;
  const issueNames = issues.map(issue => o(`readiness.checks.${issue.id}.title`)).join(', ');

  if (layout === 'rail') {
    const muted = isDark ? 'text-slate-400' : 'text-slate-500';
    const cell = 'flex w-full flex-col items-center gap-1 rounded-lg py-1.5 text-center';
    const railIcon = 'h-4 w-4';
    const vitals = [
      { key: 'battery', label: o('strip.battery'), short: o('strip.short.battery'), icon: t?.power.charging ? <BatteryCharging className={railIcon} aria-hidden="true" /> : <Battery className={railIcon} aria-hidden="true" />, value: show(percent, n => `${Math.round(n)}%`), full: show(percent, n => `${Math.round(n)}%`), tip: join([powerText, leftText, trendText]), tone: '' },
      { key: 'temperature', label: o('strip.temperature'), short: o('strip.short.temperature'), icon: <Thermometer className={railIcon} aria-hidden="true" />, value: show(t?.power.cpuTempC ?? null, n => formatTemp(n, unit).replace(/[CF]$/, '')), full: show(t?.power.cpuTempC ?? null, n => formatTemp(n, unit)), tip: t ? o('strip.batteryTemp', { value: show(t.power.batteryTempC, n => formatTemp(n, unit)) }) : null, tone: '' },
      // The quality word, not the dBm figure, which nobody reads at a glance. The figure stays in the tooltip.
      { key: 'wifi', label: o('strip.wifi'), short: o('strip.short.wifi'), icon: signal ? <SignalBars bars={signal.bars} large /> : <Wifi className={railIcon} aria-hidden="true" />, value: signalText ?? '-', full: show(dbm, n => `${signalText} (${Math.round(n)} dBm)`), tip: bandText, tone: '' },
      { key: 'storage', label: o('strip.storage'), short: o('strip.short.storage'), icon: <HardDrive className={railIcon} aria-hidden="true" />, value: storageTime ?? show(free, n => `${Math.round(n)} GB`), full: join([show(free, n => `${gb(n)} GB`), storageTime === null ? null : o('strip.left', { time: storageTime })]) ?? '-', tip: join([totalGb === null ? null : o('strip.freeOf', { total: gb(totalGb) }), storageTip]), tone: storageTone || (volume?.usedPercent != null && volume.usedPercent >= 90 ? 'text-red-500' : '') },
    ];
    return (
      <section aria-label={o('strip.label')} className={`flex flex-col items-stretch gap-1.5 border-t pt-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        {vitals.map(v => {
          const body = (
            <>
              <span className={muted}>{v.icon}</span>
              {/* A long word ("Excellent") is set a size smaller, so the narrow rail shows all of it. */}
              <span className={`font-display max-w-full truncate font-semibold leading-none tabular-nums ${String(v.value).length > 8 ? 'text-[0.625rem] tracking-tighter' : 'text-[0.6875rem]'} ${v.tone}`}>{v.value}</span>
              <span className={`max-w-full text-center text-[0.6875rem] font-medium leading-tight ${muted}`} aria-hidden="true">{v.short}</span>
            </>
          );
          // Free up space belongs to the storage it frees, so the Storage gauge is the button rather than a cell of its own among the readings.
          if (v.key === 'storage' && onFreeUpSpace && free !== null) {
            return (
              <Tip key={v.key} text={join([`${v.label}: ${v.full}`, v.tip, o('cleanup.buttonTip')])} describe={false} className="block">
                <button type="button" onClick={onFreeUpSpace} aria-label={`${v.label}: ${v.full}. ${o('cleanup.button')}`} className={`${cell} transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}>
                  {body}
                </button>
              </Tip>
            );
          }
          return (
            <Tip key={v.key} text={join([`${v.label}: ${v.full}`, v.tip])} focusable describe={false} className="block">
              <span className={cell} aria-label={`${v.label}: ${v.full}`}>{body}</span>
            </Tip>
          );
        })}
        <Tip text={join([o(`verdict.${verdict}`, { count: issues.length }), issueNames || o('strip.allClear')])} describe={false} className="block">
          <button
            type="button"
            onClick={onOpenReadiness}
            aria-expanded={readinessOpen}
            aria-label={`${o('strip.readiness')}: ${o(`verdict.${verdict}`, { count: issues.length })}`}
            className={`${cell} transition ${readinessOpen ? 'bg-accent-500/15' : isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
          >
            <span className={`flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[0.6875rem] font-bold leading-none tabular-nums text-white ${verdictTone}`}>
              {issues.length > 0 ? issues.length : <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />}
            </span>
            <span className={`max-w-full truncate text-[0.6875rem] font-medium leading-none ${muted}`} aria-hidden="true">{issues.length > 0 ? o('strip.short.toCheck') : o('strip.short.readiness')}</span>
          </button>
        </Tip>
      </section>
    );
  }

  return (
    <section aria-label={o('strip.label')} className="grid grid-cols-3 gap-x-1 sm:grid-cols-[repeat(3,minmax(0,1fr))_minmax(0,2fr)_minmax(0,1fr)]">
      <VitalTile
        isDark={isDark}
        label={o('strip.battery')}
        icon={t?.power.charging ? <BatteryCharging className={ICON} aria-hidden="true" /> : <Battery className={ICON} aria-hidden="true" />}
        value={show(percent, n => `${Math.round(n)}%`)}
        note={left === null ? undefined : formatDuration(left * 60)}
        tip={join([powerText, leftText, trendText])}
      />
      <VitalTile
        isDark={isDark}
        label={o('strip.temperature')}
        short={o('strip.tiny.temperature')}
        icon={<Thermometer className={ICON} aria-hidden="true" />}
        value={show(t?.power.cpuTempC ?? null, n => formatTemp(n, unit))}
        tip={t ? o('strip.batteryTemp', { value: show(t.power.batteryTempC, n => formatTemp(n, unit)) }) : null}
      />
      <VitalTile
        isDark={isDark}
        label={o('strip.wifi')}
        icon={signal ? <SignalBars bars={signal.bars} /> : <Wifi className={ICON} aria-hidden="true" />}
        value={signalText ?? '-'}
        tip={join([show(dbm, n => `${Math.round(n)} dBm`), bandText])}
      />
      <VitalTile
        isDark={isDark}
        label={o('strip.storage')}
        icon={<HardDrive className={ICON} aria-hidden="true" />}
        value={show(free, n => `${gb(n)} GB`)}
        note={storageTime === null ? undefined : o('strip.left', { time: storageTime })}
        tip={join([totalGb === null ? null : o('strip.freeOf', { total: gb(totalGb) }), storageTip])}
        tone={storageTone || (volume?.usedPercent != null && volume.usedPercent >= 90 ? 'text-red-500' : '')}
        action={onFreeUpSpace && free !== null && (
          <Tip text={o('cleanup.buttonTip')} describe={false} className="inline-flex">
            <button
              type="button"
              onClick={onFreeUpSpace}
              className={`${buttonClasses(isDark)} !gap-1 !whitespace-nowrap !px-2 !py-0.5 !text-[0.6875rem]`}
            >
              <Eraser className="h-3 w-3" aria-hidden="true" />
              {o('cleanup.button')}
            </button>
          </Tip>
        )}
      />
      <Tip text={issueNames || o('strip.allClear')} className="col-span-2 block h-full sm:col-span-1">
        <button
          type="button"
          onClick={onOpenReadiness}
          aria-expanded={readinessOpen}
          // A button centers what is inside it when it is taller than its content (the Storage gauge makes the row taller), so keep it at the top like the other gauges.
          className={`${VITAL_CELL} !flex w-full flex-col justify-start text-left transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
        >
          <span className={`${VITAL_LABEL} ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
            <span className={`h-2 w-2 shrink-0 rounded-full ${verdictTone}`} aria-hidden="true" />
            {o('strip.readiness')}
          </span>
          <span className="font-display block truncate text-[0.8125rem] font-semibold leading-tight">{o(`verdict.${verdict}`, { count: issues.length })}</span>
        </button>
      </Tip>
    </section>
  );
}
