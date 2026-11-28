/** Where the telescope points: a compass for azimuth, a bar for altitude, the coordinates, and what the tilt sensor reads. */
import { useTranslation } from 'react-i18next';
import { Compass } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { Fact } from './parts';
import { DASH, show } from './helpers';
import { formatNumber } from '../../../lib/formatLocale';
import { formatDecDms, formatRaHms } from '../../../lib/seestarCoords';
import type { ScopeTelemetry } from '../../../lib/api/seestarScope';
import { TrackingSwitch, type TrackingControl } from './TrackingSwitch';

const SIZE = 168;
const CENTER = SIZE / 2;
const RADIUS = 70;

function point(azimuthDeg: number, radius: number): { x: number; y: number } {
  const a = (azimuthDeg * Math.PI) / 180;
  return { x: CENTER + radius * Math.sin(a), y: CENTER - radius * Math.cos(a) };
}

function CompassDial({ azimuth, label }: { azimuth: number | null; label: string }) {
  const { t } = useTranslation('settings');
  const letters: Array<[number, string]> = [[0, 'n'], [90, 'e'], [180, 's'], [270, 'w']];
  const tip = azimuth === null ? null : point(azimuth, RADIUS - 8);
  const tail = azimuth === null ? null : point(azimuth + 180, 14);
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-52 w-52 shrink-0 text-slate-400">
      <circle cx={CENTER} cy={CENTER} r={RADIUS} fill="none" stroke="currentColor" strokeOpacity="0.35" />
      {Array.from({ length: 36 }, (_, i) => i * 10).map(deg => {
        const long = deg % 90 === 0;
        const a = point(deg, RADIUS);
        const b = point(deg, RADIUS - (long ? 9 : deg % 30 === 0 ? 6 : 3));
        return <line key={deg} x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="currentColor" strokeOpacity={long ? 0.7 : 0.35} />;
      })}
      {letters.map(([deg, key]) => {
        const at = point(deg, RADIUS - 20);
        return (
          <text key={key} x={at.x} y={at.y} textAnchor="middle" dominantBaseline="central" fontSize="11" fontWeight={deg === 0 ? 700 : 500} fill={deg === 0 ? 'var(--color-accent-500)' : 'currentColor'}>
            {t(`telescopeControl.ops.compass.${key}`)}
          </text>
        );
      })}
      {tip && tail && (
        <>
          <line x1={tail.x} y1={tail.y} x2={tip.x} y2={tip.y} stroke="var(--color-accent-500)" strokeWidth="2.5" strokeLinecap="round" />
          <circle cx={tip.x} cy={tip.y} r="4" fill="var(--color-accent-500)" />
        </>
      )}
      <circle cx={CENTER} cy={CENTER} r="3" fill="currentColor" />
    </svg>
  );
}

/** Altitude from straight down to the zenith on one bar, with the horizon marked, so a scope folded below it reads as such. */
function AltitudeBar({ altitude, label }: { altitude: number | null; label: string }) {
  const { t } = useTranslation('settings');
  const H = 150;
  const y = (alt: number) => ((90 - alt) / 180) * H;
  const clamped = altitude === null ? null : Math.max(-90, Math.min(90, altitude));
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 70 ${H + 20}`} className="h-52 w-16 shrink-0 text-slate-400">
      <g transform="translate(0 10)">
        <rect x="8" y="0" width="12" height={y(0)} rx="3" fill="var(--color-accent-500)" fillOpacity="0.1" stroke="currentColor" strokeOpacity="0.35" />
        <rect x="8" y={y(0)} width="12" height={H - y(0)} rx="3" fill="currentColor" fillOpacity="0.18" stroke="currentColor" strokeOpacity="0.35" />
        <line x1="4" x2="24" y1={y(0)} y2={y(0)} stroke="currentColor" strokeOpacity="0.8" />
        <text x="28" y={y(0)} dominantBaseline="central" fontSize="9" fill="currentColor">{t('telescopeControl.ops.horizon')}</text>
        <text x="28" y={y(90) + 4} dominantBaseline="central" fontSize="9" fill="currentColor">90°</text>
        <text x="28" y={y(-90) - 4} dominantBaseline="central" fontSize="9" fill="currentColor">-90°</text>
        {clamped !== null && (
          <>
            <line x1="2" x2="26" y1={y(clamped)} y2={y(clamped)} stroke="var(--color-accent-500)" strokeWidth="2.5" strokeLinecap="round" />
            <circle cx="14" cy={y(clamped)} r="4" fill="var(--color-accent-500)" />
          </>
        )}
      </g>
    </svg>
  );
}

export function PointingPanel({ isDark, telemetry, tracking }: { isDark: boolean; telemetry: ScopeTelemetry; tracking?: TrackingControl }) {
  const { t } = useTranslation('settings');
  const { pointing, tilt, mount } = telemetry;
  const degrees = (n: number) => `${formatNumber(n, { minimumFractionDigits: 1, maximumFractionDigits: 1 })}°`;
  const g = (n: number | null) => (n === null ? DASH : formatNumber(n, { minimumFractionDigits: 3, maximumFractionDigits: 3 }));

  return (
    <SessionPanel title={t('telescopeControl.ops.pointing.title')} icon={Compass}>
      <div className="flex flex-1 flex-wrap items-center gap-5">
        <div className="flex items-center gap-1">
          <CompassDial azimuth={pointing.azDeg} label={t('telescopeControl.ops.pointing.azimuth')} />
          <AltitudeBar altitude={pointing.altDeg} label={t('telescopeControl.ops.pointing.altitude')} />
        </div>
        <dl className="min-w-[14rem] max-w-sm flex-1 space-y-1.5">
          <Fact isDark={isDark} label={t('telescopeControl.ops.pointing.azimuth')}>{show(pointing.azDeg, degrees)}</Fact>
          <Fact isDark={isDark} label={t('telescopeControl.ops.pointing.altitude')}>{show(pointing.altDeg, degrees)}</Fact>
          <Fact isDark={isDark} label={t('telescopeControl.ops.pointing.ra')}>{show(pointing.raHours, formatRaHms)}</Fact>
          <Fact isDark={isDark} label={t('telescopeControl.ops.pointing.dec')}>{show(pointing.decDeg, formatDecDms)}</Fact>
          {mount.moveType && mount.moveType !== 'none' && <Fact isDark={isDark} label={t('telescopeControl.ops.pointing.moving')}>{mount.moveType}</Fact>}
          {tracking && (
            <Fact isDark={isDark} label={t('telescopeControl.mount.tracking')}>
              <TrackingSwitch isDark={isDark} {...tracking} />
            </Fact>
          )}
          <div className={`mt-3 border-t pt-2 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
            {/* The raw gravity vector is a debugging figure: it rides on the tilt reading as a tooltip instead of a row of its own. */}
            <Fact isDark={isDark} label={t('telescopeControl.ops.pointing.tilt')}>
              <span title={`${t('telescopeControl.ops.pointing.gravity')}: ${g(tilt.x)} ${g(tilt.y)} ${g(tilt.z)}`}>{show(tilt.angleDeg, degrees)}</span>
            </Fact>
          </div>
        </dl>
      </div>
    </SessionPanel>
  );
}
