import type { UseMutationResult } from '@tanstack/react-query';
import { Radar } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { FoundDevice, scanForDevices } from '../../lib/api/telescopes';
import { choiceSelected } from '../filters/selection';
import { Button } from '../ui/Button';

/** The caller owns the scan, so the button and its results can sit in different places. */
export type DeviceScan = UseMutationResult<Awaited<ReturnType<typeof scanForDevices>>, Error, void>;

export function FindDeviceButton({ scan, size }: { scan: DeviceScan; size?: 'sm' }) {
  const { t } = useTranslation('settings');
  return (
    <Button variant="secondary" size={size} className="shrink-0" onClick={() => scan.mutate()} disabled={scan.isPending}>
      <Radar className={`h-4 w-4 ${scan.isPending ? 'animate-pulse' : ''}`} aria-hidden="true" />
      {scan.isPending ? t('addTelescopeModal.findDeviceScanning') : t('addTelescopeModal.findDevice')}
    </Button>
  );
}

/** What the scan found, as a list to pick from, or why it found nothing. */
export function FindDeviceResults({ scan, address, onPick, helperClass, isDark }: {
  scan: DeviceScan;
  /** The address in the field now, to mark the device it belongs to. */
  address: string;
  onPick: (device: FoundDevice) => void;
  helperClass: string;
  isDark: boolean;
}) {
  const { t } = useTranslation('settings');
  if (scan.isError) {
    return <p role="alert" className={`mt-1.5 text-xs ${isDark ? 'text-red-400' : 'text-red-600'}`}>{t('addTelescopeModal.findDeviceFailed')}</p>;
  }
  if (!scan.data) return null;
  const { devices, subnets } = scan.data;
  if (devices.length === 0) {
    return (
      <p role="status" className={helperClass}>
        {subnets.length === 0
          ? t('addTelescopeModal.findDeviceNoNetwork')
          : t('addTelescopeModal.findDeviceNone', { subnets: subnets.join(', ') })}
      </p>
    );
  }
  return (
    <div className="mt-2 space-y-1">
      <p role="status" className={helperClass}>{t('addTelescopeModal.findDevicePick', { count: devices.length })}</p>
      {devices.map(d => {
        const picked = address.trim() === d.host;
        return (
          <button
            key={d.host}
            type="button"
            aria-pressed={picked}
            onClick={() => onPick(d)}
            className={`flex w-full items-center justify-between gap-3 rounded-xl px-3 py-2 text-left text-sm transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60 ${
              picked
                ? choiceSelected(isDark)
                : isDark ? 'bg-slate-800/70 text-slate-200 hover:bg-slate-800' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'
            }`}
          >
            <span className="font-medium">{d.label}</span>
            <span className="tabular-nums opacity-70">{d.name ? `${d.name} · ${d.host}` : d.host}</span>
          </button>
        );
      })}
    </div>
  );
}
