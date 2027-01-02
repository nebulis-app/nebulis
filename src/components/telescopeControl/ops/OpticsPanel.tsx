/** The optics as the scope measured them: its field of view drawn to scale (with the Full Moon beside it), and the focal length its last plate solve fits. */
import { Tip } from '../../ui/Tip';
import { useEffect, useState } from 'react';
import { useMutation } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Aperture, Loader2 } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { Fact } from './parts';
import { DASH, plateScale, show } from './helpers';
import { formatNumber } from '../../../lib/formatLocale';
import { formatDecDms, formatRaHms } from '../../../lib/seestarCoords';
import { startSolve, type ScopeTelemetry } from '../../../lib/api/seestarScope';
import { useControlClock } from '../../../hooks/useControlClock';

/** The Moon's mean angular diameter in degrees. */
const MOON_DEGREES = 0.52;
const BOX = 150;

function FieldDiagram({ shortDeg, longDeg, label, moonLabel }: { shortDeg: number; longDeg: number; label: string; moonLabel: string }) {
  const scale = BOX / Math.max(longDeg, MOON_DEGREES);
  const w = shortDeg * scale;
  const h = longDeg * scale;
  const moon = (MOON_DEGREES * scale) / 2;
  const left = (BOX - w) / 2;
  const top = (BOX - h) / 2;
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${BOX} ${BOX}`} className="h-40 w-40 shrink-0 text-slate-400">
      <rect x={left} y={top} width={w} height={h} rx="3" fill="var(--color-accent-500)" fillOpacity="0.12" stroke="var(--color-accent-500)" strokeWidth="1.5" />
      <circle cx={BOX / 2} cy={BOX / 2} r={moon} fill="currentColor" fillOpacity="0.2" stroke="currentColor" strokeDasharray="3 3" strokeOpacity="0.8" />
      <text x={BOX / 2} y={BOX / 2} textAnchor="middle" dominantBaseline="central" fontSize="8" fill="currentColor">{moonLabel}</text>
    </svg>
  );
}

export function OpticsPanel({ isDark, id, canEdit, telemetry }: { isDark: boolean; id: string; canEdit: boolean; telemetry: ScopeTelemetry }) {
  const { clock, day } = useControlClock();
  const { t } = useTranslation('settings');
  const o = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.ops.optics.${key}`, options);
  const { solve, device, cameras } = telemetry;
  const pixel = cameras.main?.pixelSizeUm ?? null;
  const configured = device.focalLengthMm;
  const measured = solve?.focalLengthMm ?? null;
  const mm = (n: number) => `${formatNumber(n, { maximumFractionDigits: 1 })} mm`;
  const deg = (n: number) => `${formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}°`;
  const arcsec = (n: number | null) => (n === null ? DASH : `${formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}″`);
  const offByPercent = configured && measured ? ((measured - configured) / configured) * 100 : null;
  const hasField = solve?.fovShortDeg != null && solve.fovLongDeg != null;
  const [solving, setSolving] = useState(false);
  const solveNow = useMutation({ mutationFn: () => startSolve(id), onSuccess: () => setSolving(true) });
  useEffect(() => {
    if (!solving) return;
    const timer = setTimeout(() => setSolving(false), 10_000);
    return () => clearTimeout(timer);
  }, [solving]);

  return (
    <SessionPanel title={o('title')} icon={Aperture}>
      <div className="flex flex-wrap items-center gap-5">
        {hasField && solve?.fovShortDeg != null && solve.fovLongDeg != null && (
          <FieldDiagram shortDeg={solve.fovShortDeg} longDeg={solve.fovLongDeg} label={o('fieldLabel')} moonLabel={o('moon')} />
        )}
        <dl className="min-w-[14rem] max-w-sm flex-1 space-y-1.5">
          <Fact isDark={isDark} label={o('configured')}>{show(configured, mm)}</Fact>
          <Fact isDark={isDark} label={o('measured')}>
            {show(measured, mm)}
            {offByPercent !== null && <span className="ml-2 text-xs opacity-70">{`${offByPercent > 0 ? '+' : ''}${formatNumber(offByPercent, { maximumFractionDigits: 1 })}%`}</span>}
          </Fact>
          <Fact isDark={isDark} label={o('plateScale')}>{arcsec(plateScale(pixel, measured ?? configured))}</Fact>
          <Fact isDark={isDark} label={o('field')}>
            {hasField && solve?.fovShortDeg != null && solve.fovLongDeg != null ? `${deg(solve.fovShortDeg)} × ${deg(solve.fovLongDeg)}` : DASH}
          </Fact>
        </dl>
      </div>
      <div className={`mt-4 space-y-1.5 border-t pt-3 ${isDark ? 'border-slate-800' : 'border-slate-200'}`}>
        <div className="flex items-center justify-between gap-2">
          <h3 className={`text-xs font-semibold ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{o('lastSolve')}</h3>
          <Tip text={o('solveHint')} describe={false} className="inline-flex">
            <button
              type="button"
              disabled={!canEdit || solveNow.isPending || solving}
              onClick={() => solveNow.mutate()}
              className={`inline-flex items-center gap-1.5 rounded-lg px-2 py-1 text-xs font-medium transition disabled:opacity-40 ${isDark ? 'bg-slate-800 text-slate-200 hover:bg-slate-700' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}`}
            >
              {(solveNow.isPending || solving) && <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />}
              {solving ? o('solving') : o('solveNow')}
            </button>
          </Tip>
        </div>
        {solve === null || solve.raHours === null ? (
          <p className="text-sm opacity-70">{o('noSolve')}</p>
        ) : (
          <dl className="grid gap-x-10 gap-y-1.5 md:grid-cols-2">
            <div className="md:col-span-2"><Fact isDark={isDark} label={o('where')}>{`${formatRaHms(solve.raHours)}  ${solve.decDeg === null ? DASH : formatDecDms(solve.decDeg)}`}</Fact></div>
            <Fact isDark={isDark} label={o('stars')}>{show(solve.stars, n => formatNumber(n))}</Fact>
            <Fact isDark={isDark} label={o('rotation')}>{show(solve.angleDeg, n => `${formatNumber(n, { maximumFractionDigits: 1 })}°`)}</Fact>
            {solve.at && <Fact isDark={isDark} label={o('lastSolveAt')}>{`${day(new Date(solve.at), { month: 'short', day: 'numeric' })} ${clock(new Date(solve.at))}`}</Fact>}
          </dl>
        )}
      </div>
    </SessionPanel>
  );
}
