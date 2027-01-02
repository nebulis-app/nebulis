/**
 * Polar alignment with the telescope's own three-point routine, and the result drawn as a target: the dot is where the mount's axis
 * is, the center is the pole, and the arrow is the correction to make. The scope keeps its last result, so the target is there on
 * opening the page, not only after a run.
 */
import { useId, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Loader2, Square, Target } from 'lucide-react';
import { SessionPanel } from '../../ui/Panel';
import { Fact } from './parts';
import { buttonClasses } from '../styles';
import { formatNumber } from '../../../lib/formatLocale';
import { THRESHOLDS } from '../../../lib/scopeReadiness';
import {
  POLAR_ALIGN_BANDS, cancelPolarAlign, getPolarAlign, startPolarAlign, type PolarAlignState, type ScopeTelemetry,
} from '../../../lib/api/seestarScope';
import { Select } from '../../ui/Select';
import { useControlClock } from '../../../hooks/useControlClock';

const SIZE = 220;
const CENTER = SIZE / 2;
const OUTER = 92;
/** The target's outer ring, the smallest of these that holds the error with room to spare. */
const RANGES = [0.5, 1, 2, 5, 10];

interface Error3 { totalDeg: number; azimuthDeg: number; altitudeDeg: number; at?: string | null }

function toneOf(totalDeg: number): string {
  return totalDeg <= THRESHOLDS.polarGoodDeg ? '#10b981' : totalDeg <= THRESHOLDS.polarFairDeg ? '#f59e0b' : '#ef4444';
}

function Target_({ error, label }: { error: Error3 | null; label: string }) {
  // Each pane's target owns its arrow marker: an `id` is document-wide, so a
  // fixed one made the second pane's arrow draw in the first pane's tone.
  const arrowId = `polar-arrow-${useId()}`;
  const biggest = error ? Math.max(Math.abs(error.azimuthDeg), Math.abs(error.altitudeDeg), error.totalDeg) : 0;
  const range = RANGES.find(r => r >= biggest * 1.15) ?? RANGES[RANGES.length - 1];
  const px = (deg: number) => (deg / range) * OUTER;
  const dot = error ? { x: CENTER + px(error.azimuthDeg), y: CENTER - px(error.altitudeDeg) } : null;
  const tone = error ? toneOf(error.totalDeg) : 'currentColor';
  const goodRadius = Math.min(OUTER, px(THRESHOLDS.polarGoodDeg));
  return (
    <svg role="img" aria-label={label} viewBox={`0 0 ${SIZE} ${SIZE}`} className="h-56 w-56 shrink-0 text-slate-400">
      <defs>
        <marker id={arrowId} viewBox="0 0 10 10" refX="8" refY="5" markerWidth="6" markerHeight="6" orient="auto-start-reverse">
          <path d="M 0 0 L 10 5 L 0 10 z" fill={tone} />
        </marker>
      </defs>
      <circle cx={CENTER} cy={CENTER} r={goodRadius} fill="#10b981" fillOpacity="0.14" />
      {[1, 2, 3].map(i => <circle key={i} cx={CENTER} cy={CENTER} r={(OUTER * i) / 3} fill="none" stroke="currentColor" strokeOpacity="0.3" />)}
      <line x1={CENTER - OUTER} x2={CENTER + OUTER} y1={CENTER} y2={CENTER} stroke="currentColor" strokeOpacity="0.4" />
      <line y1={CENTER - OUTER} y2={CENTER + OUTER} x1={CENTER} x2={CENTER} stroke="currentColor" strokeOpacity="0.4" />
      <text x={CENTER + OUTER - 2} y={CENTER + OUTER / 3 - 4} textAnchor="end" fontSize="9" fill="currentColor">{`${formatNumber(range, { maximumFractionDigits: 1 })}°`}</text>
      {dot && (
        <>
          <line x1={dot.x} y1={dot.y} x2={CENTER} y2={CENTER} stroke={tone} strokeWidth="2" strokeDasharray="4 3" markerEnd={`url(#${arrowId})`} />
          <circle cx={dot.x} cy={dot.y} r="6" fill={tone} />
        </>
      )}
      <circle cx={CENTER} cy={CENTER} r="2.5" fill="currentColor" />
    </svg>
  );
}

interface Props {
  isDark: boolean;
  id: string;
  telemetry: ScopeTelemetry;
  busy: boolean;
}

export function PolarAlignPanel({ isDark, id, telemetry, busy }: Props) {
  const { dateTime } = useControlClock();
  const { t } = useTranslation('settings');
  const queryClient = useQueryClient();
  const p = (key: string, options?: Record<string, unknown>) => t(`telescopeControl.scope.polar.${key}`, options);
  const [band, setBand] = useState<number>(3);
  const key = ['seestar-polar', id] as const;
  const query = useQuery({
    queryKey: key,
    queryFn: () => getPolarAlign(id),
    refetchInterval: q => (q.state.data?.phase === 'running' ? 2000 : false),
    retry: false,
  });
  const run: PolarAlignState | undefined = query.data;
  const running = run?.phase === 'running';
  const onNext = (next: PolarAlignState) => {
    queryClient.setQueryData(key, next);
    void queryClient.invalidateQueries({ queryKey: ['seestar-telemetry', id] });
  };
  const start = useMutation({ mutationFn: (restart: boolean) => startPolarAlign(id, restart, band), onSuccess: onNext });
  const stop = useMutation({ mutationFn: () => cancelPolarAlign(id), onSuccess: onNext });
  const ready = telemetry.mount.eqMode === true && !busy;

  // What to draw: this run's measurement while it goes or after it finishes, otherwise the one the scope kept from its last run.
  const live = run?.phase === 'running' || run?.phase === 'done' ? run.error : null;
  const kept = telemetry.polar && telemetry.polar.totalDeg !== null && telemetry.polar.azimuthDeg !== null && telemetry.polar.altitudeDeg !== null
    ? { totalDeg: telemetry.polar.totalDeg, azimuthDeg: telemetry.polar.azimuthDeg, altitudeDeg: telemetry.polar.altitudeDeg, at: telemetry.polar.at }
    : null;
  const shown: Error3 | null = live ?? kept;
  const deg = (n: number) => `${formatNumber(n, { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })}°`;
  const error = start.error ?? stop.error;

  return (
    <SessionPanel title={p('title')} icon={Target}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-5">
          <Target_ error={shown} label={t('telescopeControl.ops.polar.targetLabel')} />
          <div className="min-w-[13rem] flex-1 space-y-3">
            {shown ? (
              <dl className="space-y-1.5">
                <Fact isDark={isDark} label={t('telescopeControl.ops.polar.total')}><span style={{ color: toneOf(shown.totalDeg) }}>{`${formatNumber(shown.totalDeg, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}°`}</span></Fact>
                <Fact isDark={isDark} label={t('telescopeControl.ops.polar.azimuth')}>{deg(shown.azimuthDeg)}</Fact>
                <Fact isDark={isDark} label={t('telescopeControl.ops.polar.altitude')}>{deg(shown.altitudeDeg)}</Fact>
              </dl>
            ) : (
              <p className="text-sm opacity-70">{t('telescopeControl.ops.polar.noResult')}</p>
            )}
            {shown && !running && <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{p('advice')}</p>}
            {!run && kept?.at && (
              <p className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
                {t('telescopeControl.ops.polar.lastSeen', { time: dateTime(new Date(kept.at), { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) })}
              </p>
            )}
            {running && run?.step && (
              <p className="flex items-center gap-2 text-sm" role="status">
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
                {t(`telescopeControl.scope.polar.steps.${run.step}`)}
              </p>
            )}
          </div>
        </div>

        {telemetry.mount.eqMode !== true && <p className="text-sm opacity-80">{p('needEq')}</p>}
        {run && (run.phase === 'failed' || run.phase === 'cancelled') && run.message && <p role="alert" className="text-sm text-red-500">{run.message}</p>}

        <div className="flex flex-wrap items-center gap-2">
          <label className="flex items-center gap-1.5 text-sm">
            <span className={isDark ? 'text-slate-400' : 'text-slate-500'}>{p('band')}</span>
            <Select isDark={isDark} size="sm" className="w-auto" value={band} disabled={running} onChange={e => setBand(Number(e.target.value))}>
              {POLAR_ALIGN_BANDS.map(b => <option key={b} value={b}>{p(`bands.${b}`)}</option>)}
            </Select>
          </label>
          {!running && (
            <>
              <button type="button" className={buttonClasses(isDark, 'accent')} disabled={!ready || start.isPending} onClick={() => start.mutate(true)}>{p('start')}</button>
              <button type="button" className={buttonClasses(isDark)} disabled={!ready || start.isPending} onClick={() => start.mutate(false)}>{p('again')}</button>
            </>
          )}
          {running && (
            <button type="button" className={buttonClasses(isDark, 'danger')} disabled={stop.isPending} onClick={() => stop.mutate()}>
              <Square className="h-4 w-4" aria-hidden="true" />
              {p('stop')}
            </button>
          )}
        </div>
        {error && <p role="alert" className="text-sm text-red-500">{error.message}</p>}
      </div>
    </SessionPanel>
  );
}
