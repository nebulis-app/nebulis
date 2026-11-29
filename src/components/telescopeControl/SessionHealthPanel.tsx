import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Activity } from 'lucide-react';
import { SessionPanel } from '../ui/Panel';
import { Tip } from '../ui/Tip';
import { MICRO_LABEL } from './styles';
import { getSeestarHealth, type HealthFrame, type HealthReason, type SessionHealth } from '../../lib/api/seestarControl';

interface Props {
  isDark: boolean;
  /** Telescope profile id. */
  id: string;
  /** Poll quickly: a capture made from this page is running and its frames arrive every few seconds. */
  fast?: boolean;
  /** No run is going: the panel is the record of the session that ended, titled with its target, and goes once the telescope points at another object. */
  ended?: boolean;
  /** The catalog object the mount points at now, if known. */
  pointingAt?: string | null;
}

const CATALOG_ID = /^(M|NGC|IC|SH2|C|ABELL|B|LDN|VDB)\d+$/;
const compact = (value: string) => value.toUpperCase().replace(/[^A-Z0-9]/g, '');
/** Two designations that are both catalog ids and differ. A folder named in words cannot be compared, so it counts as the same. */
const differentObjects = (a: string | null, b: string | null) => {
  if (!a || !b) return false;
  const [x, y] = [compact(a), compact(b)];
  return CATALOG_ID.test(x) && CATALOG_ID.test(y) && x !== y;
};

const POLL_MS = 20_000;
const FAST_POLL_MS = 5_000;

const GRADE_COLOR: Record<HealthFrame['grade'], string> = { good: '#34d399', fair: '#fbbf24', bad: '#f87171' };
const STATUS_TONE: Record<SessionHealth['assessment']['status'], string> = {
  unknown: 'bg-slate-500/15 text-slate-400',
  good: 'bg-emerald-500/15 text-emerald-500',
  watch: 'bg-amber-500/15 text-amber-500',
  poor: 'bg-red-500/15 text-red-500',
};

/** A small line chart of one measurement across tonight's frames, with the start-of-night level as a dashed line and a dot per frame colored by its grade. */
function Trend({ frames, pick, baseline, label, unit }: {
  frames: HealthFrame[];
  pick: (f: HealthFrame) => number | null;
  baseline: number | null;
  label: string;
  unit: (v: number) => string;
}) {
  const W = 600;
  const H = 70;
  const pad = 6;
  const points = frames.map((f, i) => ({ f, v: pick(f), i })).filter((p): p is { f: HealthFrame; v: number; i: number } => p.v !== null);
  if (points.length < 2) return null;
  const values = points.map(p => p.v);
  const rawLo = Math.min(...values, baseline ?? Infinity);
  const rawHi = Math.max(...values, baseline ?? -Infinity);
  // Never zoom in tighter than 15% of the level, so the ordinary frame-to-frame noise reads as flat and only a real change reads as a trend.
  const mid = (rawLo + rawHi) / 2;
  const span = Math.max(rawHi - rawLo, Math.abs(mid) * 0.15, 1e-6);
  const lo = mid - span / 2;
  const x = (i: number) => pad + (frames.length === 1 ? 0 : (i / (frames.length - 1)) * (W - 2 * pad));
  const y = (v: number) => H - pad - ((v - lo) / span) * (H - 2 * pad);
  const last = points[points.length - 1].v;

  return (
    <figure className="space-y-1">
      <figcaption className="flex items-baseline justify-between text-xs">
        <span className={`opacity-70 ${MICRO_LABEL}`}>{label}</span>
        <span className="font-mono tabular-nums">{unit(last)}</span>
      </figcaption>
      <svg viewBox={`0 0 ${W} ${H}`} className="h-9 w-full [@media(max-height:760px)]:h-6" role="img" aria-label={`${label}: ${unit(last)}`} preserveAspectRatio="none">
        {baseline !== null && (
          <line x1={pad} x2={W - pad} y1={y(baseline)} y2={y(baseline)} stroke="currentColor" strokeOpacity="0.3" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
        )}
        <polyline
          fill="none" stroke="currentColor" strokeOpacity="0.55" strokeWidth="1.5" vectorEffect="non-scaling-stroke"
          points={points.map(p => `${x(p.i).toFixed(1)},${y(p.v).toFixed(1)}`).join(' ')}
        />
        {points.map(p => (
          <circle key={p.f.name} cx={x(p.i)} cy={y(p.v)} r="3" fill={GRADE_COLOR[p.f.grade]} />
        ))}
      </svg>
    </figure>
  );
}

function reasonText(reason: HealthReason, t: (key: string, opts?: Record<string, unknown>) => string): string {
  switch (reason.code) {
    case 'focus': return t('telescopeControl.health.reasons.focus', { percent: reason.percentSofter });
    case 'clouds': return t('telescopeControl.health.reasons.clouds', { percent: reason.percentFewer });
    case 'trails': return t('telescopeControl.health.reasons.trails', { value: reason.elongation });
    case 'noStars': return t('telescopeControl.health.reasons.noStars');
  }
}

/**
 * How tonight's frames are holding up: star size and star count across the night, graded against the night's own typical frame, and a
 * plain verdict (focus drift, cloud, stretched stars). Shown only while the telescope's share has frames to measure.
 */
export function SessionHealthPanel({ isDark, id, fast = false, ended = false, pointingAt = null }: Props) {
  const { t } = useTranslation('settings');
  const health = useQuery({
    queryKey: ['seestar-health', id],
    queryFn: () => getSeestarHealth(id),
    refetchInterval: fast ? FAST_POLL_MS : POLL_MS,
    retry: false,
  });
  const data = health.data;
  if (!data || (data.frames.length === 0 && data.pending === 0)) {
    // A run that has just started has nothing measured yet. Say so, so the place for the charts is not an empty gap. A finished run with nothing says nothing.
    if (ended) return null;
    return (
      <SessionPanel title={t('telescopeControl.health.title')} icon={Activity} className="!p-3 [&>div:first-child]:!mb-1.5">
        <p className="text-sm opacity-70" role="status">{t('telescopeControl.health.waiting')}</p>
      </SessionPanel>
    );
  }
  // The frames are the last target's. Once the telescope is on another object they say nothing about what it is looking at.
  if (ended && differentObjects(data.target, pointingAt)) return null;

  const { assessment, frames } = data;
  const status = assessment.status;
  // What the chip stands for and how to read the charts, for whoever asks.
  const about = [
    status === 'good' && assessment.reasons.length === 0 ? t('telescopeControl.health.steady') : null,
    t('telescopeControl.health.legend'),
    data.pending > 0 ? t('telescopeControl.health.pending', { count: data.pending }) : null,
  ].filter(Boolean).join(' ');
  const chip = (
    <Tip text={about} focusable className="inline-flex">
      <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${STATUS_TONE[status]}`}>{t(`telescopeControl.health.status.${status}`)}</span>
    </Tip>
  );
  const pixels = (v: number) => t('telescopeControl.health.px', { value: v.toFixed(1) });

  return (
    <SessionPanel title={ended && data.target ? t('telescopeControl.health.ended', { name: data.target }) : t('telescopeControl.health.title')} icon={Activity} aside={chip} className="!p-3 [&>div:first-child]:!mb-1.5">
      <div className="space-y-1.5">
        {assessment.reasons.length > 0 ? (
          <ul className="space-y-1.5">
            {assessment.reasons.map(r => (
              <li key={r.code} className="text-sm">{reasonText(r, t)}</li>
            ))}
          </ul>
        ) : status === 'good' ? null : (
          <p className="text-sm opacity-70">{t('telescopeControl.health.measuring', { count: frames.length })}</p>
        )}
        <div className={`grid gap-x-5 gap-y-2 sm:grid-cols-2 ${isDark ? 'text-slate-200' : 'text-slate-700'}`}>
          <Trend frames={frames} pick={f => f.fwhm} baseline={assessment.baseline?.fwhm ?? null} label={t('telescopeControl.health.starSize')} unit={pixels} />
          <Trend frames={frames} pick={f => f.starCount} baseline={assessment.baseline?.stars ?? null} label={t('telescopeControl.health.stars')} unit={v => String(Math.round(v))} />
        </div>
      </div>
    </SessionPanel>
  );
}
