/** The telescope's hardware as it reports it: the two cameras, both focusers, the filter wheel and the features its firmware says this model has. */
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown, Cpu } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { Fact, Meter, Well } from './parts';
import { DASH, show } from './helpers';
import { formatNumber } from '../../../lib/formatLocale';
import type { ScopeCameraFacts, ScopeFocuserFacts, ScopeTelemetry } from '../../../lib/api/seestarScope';
import { setUiSetting } from '../../../lib/uiSettings';

/** Both cameras in one table, a column each, so a row such as "pixel size" is read across instead of down two boxes. */
function CameraTable({ isDark, cameras }: { isDark: boolean; cameras: Array<{ title: string; camera: ScopeCameraFacts }> }) {
  const { t } = useTranslation('settings');
  const o = (key: string) => t(`telescopeControl.ops.hardware.${key}`);
  const rows: Array<[string, (c: ScopeCameraFacts) => string]> = [
    [o('sensor'), c => (c.chipWidth != null && c.chipHeight != null ? `${formatNumber(c.chipWidth)} × ${formatNumber(c.chipHeight)}` : DASH)],
    [o('pixel'), c => show(c.pixelSizeUm, n => `${formatNumber(n, { maximumFractionDigits: 2 })} µm`)],
    [o('focal'), c => show(c.focalLengthMm, n => `${formatNumber(n, { maximumFractionDigits: 1 })} mm`)],
    [o('ratio'), c => show(c.fNumber, n => `f/${formatNumber(n, { maximumFractionDigits: 1 })}`)],
    [o('pattern'), c => c.debayer ?? DASH],
    [o('gain'), c => show(c.gain, n => formatNumber(n))],
    [o('hotPixels'), c => show(c.hotPixelCount, n => formatNumber(n))],
  ];
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  return (
    <table className="w-full text-sm">
      <thead>
        <tr>
          <td />
          {cameras.map(c => <th key={c.title} scope="col" className={`pb-1 text-right text-xs font-semibold ${muted}`}>{c.title}</th>)}
        </tr>
      </thead>
      <tbody>
        {rows.map(([label, value]) => (
          <tr key={label}>
            <th scope="row" className={`py-0.5 text-left font-normal ${muted}`}>{label}</th>
            {cameras.map(c => <td key={c.title} className="py-0.5 text-right font-display tabular-nums">{value(c.camera)}</td>)}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function FocuserRow({ isDark, title, focuser }: { isDark: boolean; title: string; focuser: ScopeFocuserFacts | null }) {
  if (!focuser) return null;
  return (
    <div className="space-y-1">
      <Fact isDark={isDark} label={title}>
        {show(focuser.position, n => formatNumber(n))}
        {focuser.max != null && <span className="opacity-60">{` / ${formatNumber(focuser.max)}`}</span>}
      </Fact>
      {focuser.position !== null && focuser.max != null && <Meter isDark={isDark} value={focuser.position} max={focuser.max} label={title} />}
    </div>
  );
}

const OPEN_KEY = 'nebulis.control.hardwareOpen';

/** The panel starts folded: it is reference, not a reading, so it keeps the room until someone wants it, and then remembers that. */
function storedOpen(): boolean {
  try {
    return localStorage.getItem(OPEN_KEY) === '1';
  } catch {
    return false;
  }
}

function rememberOpen(open: boolean): void {
  try {
    setUiSetting(OPEN_KEY, open ? '1' : '0');
  } catch {
    // Private windows and blocked storage just forget it.
  }
}

/** "wide_cam_af" as "wide cam af": the firmware's own names for its features, shown as they come. */
const featureName = (id: string) => id.replace(/_/g, ' ');

export function HardwarePanel({ isDark, telemetry }: { isDark: boolean; telemetry: ScopeTelemetry }) {
  const { t } = useTranslation('settings');
  const o = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.hardware.${key}`, options);
  const { device, cameras, focusers, filterWheel } = telemetry;
  const [open, setOpen] = useState(storedOpen);
  const bodyId = useId();
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const toggle = () => {
    rememberOpen(!open);
    setOpen(!open);
  };

  return (
    <SessionPanel title={o('title')} icon={Cpu} hideHeader>
      <h2 className="m-0">
        <button type="button" aria-expanded={open} aria-controls={bodyId} onClick={toggle} className="flex w-full items-center gap-2 text-left">
          <Cpu className="h-4 w-4 shrink-0 text-accent-500" aria-hidden="true" />
          <span className={`font-display text-[0.875rem] font-semibold tracking-tight ${isDark ? 'text-white' : 'text-slate-900'}`}>{o('title')}</span>
          {/* The firmware's build string (SEESTAR_v1.12_rv1126b 20260625) is for a bug report, not for reading: it is the line's tooltip. */}
          <span className={`ml-auto min-w-0 truncate font-display tabular-nums text-xs font-normal ${muted}`} title={device.system ?? undefined}>
            {[device.model, device.firmware].filter(Boolean).join(' · ') || DASH}
          </span>
          <ChevronDown className={`h-4 w-4 shrink-0 transition-transform ${muted} ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
        </button>
      </h2>

      <div id={bodyId} hidden={!open} className="mt-4 space-y-4">
        <div className="grid items-start gap-3 md:grid-cols-2">
          <Well isDark={isDark}>
            <CameraTable
              isDark={isDark}
              cameras={[
                ...(cameras.main ? [{ title: o('mainCamera'), camera: cameras.main }] : []),
                ...(cameras.wide ? [{ title: o('wideCamera'), camera: cameras.wide }] : []),
              ]}
            />
          </Well>
          <div className="space-y-3">
            <Well isDark={isDark} title={o('focusers')}>
              <FocuserRow isDark={isDark} title={o('mainFocuser')} focuser={focusers.main} />
              <FocuserRow isDark={isDark} title={o('wideFocuser')} focuser={focusers.wide} />
            </Well>

            {filterWheel.names.length > 0 && (
              <Well isDark={isDark} title={o('wheel')}>
                <ul className="flex flex-wrap gap-2">
                  {filterWheel.names.map((name, slot) => {
                    const active = slot === filterWheel.position;
                    const seconds = filterWheel.exposureSec?.[slot];
                    return (
                      <li
                        key={`${slot}-${name}`}
                        aria-current={active ? 'true' : undefined}
                        className={`rounded-lg border px-3 py-1.5 text-sm ${active
                          ? 'border-accent-500 bg-accent-500/15 font-medium'
                          : isDark ? 'border-slate-700 text-slate-300' : 'border-slate-300 text-slate-600'}`}
                      >
                        {name}
                        {seconds !== undefined && <span className="ml-1.5 text-xs opacity-60" title={o('testExposureTitle')}>{o('testExposure', { seconds })}</span>}
                      </li>
                    );
                  })}
                </ul>
              </Well>
            )}
          </div>
        </div>

        {device.capabilities.length > 0 && (
          <details className="text-sm">
            <summary className={`cursor-pointer ${muted}`}>{`${o('features')} (${device.capabilities.length})`}</summary>
            <ul className="mt-2 flex flex-wrap gap-1.5">
              {device.capabilities.map(id => (
                <li key={id} className={`rounded-full px-2.5 py-0.5 text-xs ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-200 text-slate-700'}`}>{featureName(id)}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </SessionPanel>
  );
}
