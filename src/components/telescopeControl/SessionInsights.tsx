/**
 * The cards about the night, placed by the page where each belongs: how long the target stays worth shooting (under the session, since it
 * describes the target), the cloud cover hour by hour for the rest of the night, and what to image
 * next (beside the card that starts a run). `parts` says which this instance draws. Each appears only when the window has room, so the page
 * still does not scroll.
 */
import { useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Cloud, Compass, Info, ListOrdered, type LucideIcon } from 'lucide-react';
import { getRawForecastForSite, getPlannerCurve, getPlannerTargets } from '../../lib/api/planner';
import type { ScopeTelemetry } from '../../lib/api/seestarScope';
import { BEST_NOW_MIN_ALT, selectBestNow } from '../../lib/bestNow';
import { getCatalogThumbnailUrl } from '../../lib/catalogImage';
import { formatDuration } from '../../lib/captureMetrics';
import { targetWindow } from '../../lib/sessionForecast';
import { Tip } from '../ui/Tip';
import type { GoToTarget } from './MountPanel';
import { MICRO_LABEL } from './styles';

export type InsightPart = 'tonight' | 'sky' | 'next';

interface Props {
  isDark: boolean;
  /** Which cards this instance draws. */
  parts: InsightPart[];
  /** The catalog id of what is being imaged or aimed at, if known. */
  objectId: string | null;
  telemetry: ScopeTelemetry | null;
  /** The observing site, whose forecast the sky card shows. */
  siteId: string | null;
  /** Something is being imaged, so there is less on the mission card and more room for these. */
  imaging: boolean;
  timeZone?: string;
  /** Puts an object in the target form, ready for the next run. It never moves the telescope. */
  onPick: (target: GoToTarget) => void;
  /** For a column that fits itself to the window (useFitColumn): each part's priority, in place of the fixed height cut-offs. */
  fit?: Partial<Record<InsightPart, number>>;
  /** The sky right now (ConditionsStrip), put at the top of the sky card. The card shows with it alone when there is no forecast. */
  skyNow?: ReactNode;
}

/** Below this much cloud in every hour left, the night reads as clear and the bars fold into one line. */
const CLEAR_SKY_PERCENT = 15;

/** A card shows only when the window is at least this tall. Below the wide layout the columns scroll anyway, so all of them show. The ones in the left column, which holds the session, the controls and the gauges, need the most room. */
const FITS = {
  tonight: { run: 'xl:[@media(max-height:759px)]:hidden', idle: 'xl:[@media(max-height:759px)]:hidden' },
  // During a run the session's figures and its health are in the right column, which leaves the left room for this from 800px up.
  sky: { run: 'xl:[@media(max-height:799px)]:hidden', idle: 'xl:[@media(max-height:899px)]:hidden' },
  next: { run: 'xl:[@media(max-height:759px)]:hidden', idle: 'hidden' },
} as const;

function Card({ isDark, title, icon: Icon, aside, className, fit, children }: { isDark: boolean; title: string; icon: LucideIcon; aside?: string | null; className: string; fit?: number; children: React.ReactNode }) {
  return (
    <section aria-label={title} data-fit={fit} className={`rounded-2xl border p-3 ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white'} ${className}`}>
      <div className="mb-1.5 flex items-center gap-2">
        <Icon className="h-3.5 w-3.5 shrink-0 text-accent-500" aria-hidden="true" />
        <h2 className="min-w-0 truncate font-display text-[0.8125rem] font-semibold">{title}</h2>
        {aside && <span className="ml-auto shrink-0 font-display tabular-nums text-xs tabular-nums opacity-80">{aside}</span>}
      </div>
      {children}
    </section>
  );
}

const CHART = { width: 320, height: 56 } as const;

/**
 * The target's height through the night, the limit it should stay above, and a line at now. The scale runs from the horizon to a little
 * above tonight's peak, so the curve uses the height it is given; the part below the horizon is left out rather than drawn as a flat line.
 */
function AltitudeCurve({ points, nowMs, label, startLabel, endLabel }: { points: Array<{ at: number; alt: number }>; nowMs: number; label: string; startLabel: string; endLabel: string }) {
  const start = points[0].at;
  const span = Math.max(1, points[points.length - 1].at - start);
  const peak = Math.max(...points.map(p => p.alt));
  const top = Math.min(90, Math.ceil((Math.max(peak, BEST_NOW_MIN_ALT) + 10) / 10) * 10);
  const x = (at: number) => ((at - start) / span) * CHART.width;
  const y = (alt: number) => CHART.height - 1 - (Math.max(0, Math.min(top, alt)) / top) * (CHART.height - 3);
  // A new segment starts wherever the curve comes back above the horizon.
  const line = points.map((p, i) => (p.alt < 0 ? '' : `${i && points[i - 1].alt >= 0 ? 'L' : 'M'}${x(p.at).toFixed(1)} ${y(p.alt).toFixed(1)}`)).join('');
  const inNight = nowMs >= start && nowMs <= start + span;
  const limitPct = (y(BEST_NOW_MIN_ALT) / CHART.height) * 100;
  return (
    <div className="flex min-h-0 flex-col xl:flex-1">
      <div className="relative min-h-0 xl:flex-1">
        <svg role="img" aria-label={label} viewBox={`0 0 ${CHART.width} ${CHART.height}`} preserveAspectRatio="none" className="block h-16 w-full xl:h-full xl:min-h-16">
          <line x1="0" x2={CHART.width} y1={CHART.height - 0.5} y2={CHART.height - 0.5} stroke="currentColor" strokeOpacity="0.15" vectorEffect="non-scaling-stroke" />
          <line x1="0" x2={CHART.width} y1={y(BEST_NOW_MIN_ALT)} y2={y(BEST_NOW_MIN_ALT)} stroke="currentColor" strokeOpacity="0.3" strokeDasharray="4 4" vectorEffect="non-scaling-stroke" />
          <path d={line} fill="none" stroke="var(--color-accent-500)" strokeWidth="1.75" vectorEffect="non-scaling-stroke" />
          {inNight && <line x1={x(nowMs)} x2={x(nowMs)} y1="0" y2={CHART.height} stroke="currentColor" strokeOpacity="0.7" vectorEffect="non-scaling-stroke" />}
        </svg>
        {/* The limit's number sits in HTML: text inside the stretched SVG would be squashed. */}
        <span aria-hidden="true" className="absolute left-0 -translate-y-full pb-px font-display tabular-nums text-[0.625rem] tabular-nums opacity-50" style={{ top: `${limitPct}%` }}>{BEST_NOW_MIN_ALT}°</span>
      </div>
      <div aria-hidden="true" className="mt-0.5 flex justify-between font-display tabular-nums text-[0.6875rem] tabular-nums opacity-60">
        <span>{startLabel}</span>
        <span>{endLabel}</span>
      </div>
    </div>
  );
}

export function SessionInsights({ isDark, parts, objectId, telemetry, siteId, imaging, timeZone, onPick, fit, skyNow }: Props) {
  const { t } = useTranslation('settings');
  const i = (key: string, values?: Record<string, unknown>) => t(`telescopeControl.insights.${key}`, values);
  // In the observing site's zone, written the way the rest of the page writes a time. A zone Intl rejects falls back to the device's.
  const time = (ms: number) => {
    const shape = { hour: 'numeric', minute: '2-digit' } as const;
    try {
      return new Date(ms).toLocaleTimeString([], { ...shape, timeZone });
    } catch {
      return new Date(ms).toLocaleTimeString([], shape);
    }
  };
  const mode = imaging ? 'run' : 'idle';
  const place = (part: InsightPart) => (fit?.[part] !== undefined ? { fit: fit[part], className: '' } : { className: FITS[part][mode] });

  const curve = useQuery({
    queryKey: ['control-curve', objectId],
    queryFn: () => getPlannerCurve(objectId ?? ''),
    enabled: objectId !== null,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const best = useQuery({
    queryKey: ['control-best-now'],
    queryFn: () => getPlannerTargets({ minAlt: 25, limit: 60 }),
    enabled: imaging && parts.includes('next'),
    refetchInterval: 60_000,
    staleTime: 30_000,
    retry: false,
  });

  // The telescope's own reading says what time it is, and moves on every 5 seconds.
  const readAt = telemetry ? Date.parse(telemetry.readAt) : curve.dataUpdatedAt;
  const curvePoints = useMemo(() => (Array.isArray(curve.data?.curve) ? curve.data.curve : []), [curve.data]);
  const points = useMemo(() => curvePoints.map(p => ({ at: Date.parse(p.time), alt: p.alt })).filter(p => Number.isFinite(p.at)), [curvePoints]);
  const span = targetWindow(curvePoints, readAt, BEST_NOW_MIN_ALT);
  // The catalog's own name for the object reads better than its id ("Horsehead Nebula", not "B33").
  const displayName = curve.data?.entry?.commonNames?.[0] || curve.data?.entry?.name || objectId;
  const nightEnd = curve.data?.nightEnd ? Date.parse(curve.data.nightEnd) : NaN;
  const nightEndMs = Number.isFinite(nightEnd) ? nightEnd : null;
  // Whole minutes of dark left, so the line does not tick every second.
  const darkLeftS = nightEndMs !== null && nightEndMs > readAt ? Math.round((nightEndMs - readAt) / 60_000) * 60 : null;
  const aboveNow = span?.altNow != null && span.altNow >= BEST_NOW_MIN_ALT;
  const peakEdge = !span || points.length < 2 ? null
    : span.peakAt === points[points.length - 1].at ? 'dawn'
    : span.peakAt === points[0].at ? 'dusk'
    : null;

  const forecast = useQuery({
    queryKey: ['control-sky-forecast', siteId],
    queryFn: () => getRawForecastForSite(siteId ?? ''),
    enabled: siteId !== null && parts.includes('sky'),
    refetchInterval: 15 * 60_000,
    staleTime: 10 * 60_000,
    retry: false,
  });
  // The rest of tonight: from the hour that is under way, up to the end of the night when it is known, otherwise 10 hours.
  const skyHours = useMemo(() => {
    const from = readAt - 30 * 60_000;
    const until = nightEndMs ?? readAt + 10 * 3_600_000;
    return (forecast.data?.hourly ?? []).filter(h => {
      const at = Date.parse(h.time);
      return at >= from && at <= until;
    }).slice(0, 14);
  }, [forecast.data, readAt, nightEndMs]);
  const skyAverage = skyHours.length > 0 ? Math.round(skyHours.reduce((sum, h) => sum + h.cloudCover, 0) / skyHours.length) : null;
  const hasHours = skyHours.length > 1 && skyAverage !== null;
  const allClear = hasHours && skyHours.every(h => h.cloudCover < CLEAR_SKY_PERCENT);

  const alternatives = useMemo(() => selectBestNow(best.data?.targets ?? [], best.dataUpdatedAt, { limit: 4, darkEnd: best.data?.nightEnd ?? best.data?.timelineEnd }).filter(row => row.target.id !== objectId).slice(0, 3), [best.data, best.dataUpdatedAt, objectId]);

  return (
    <>
      {parts.includes('sky') && (hasHours || skyNow) && (
        // With the sky now inside, the card hides itself when neither that row nor the forecast has anything to show.
        <Card
          isDark={isDark}
          title={skyNow ? i('sky.skyTitle') : i('sky.title')}
          icon={Cloud}
          aside={!hasHours ? null : allClear ? i('sky.clearUntil', { time: time(Date.parse(skyHours[skyHours.length - 1].time)) }) : i('sky.average', { percent: skyAverage })}
          {...place('sky')}
          className={`${place('sky').className} ${skyNow && !hasHours ? 'hidden has-[[data-sky-body]]:block' : ''}`}
        >
          {skyNow}
          {/* A clear night is said in the heading row; on its own (no sky now above it) the card still needs a line of body. */}
          {hasHours && (allClear ? (!skyNow && (
            <p data-sky-body className={`text-xs ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
              {i('sky.clearUntil', { time: time(Date.parse(skyHours[skyHours.length - 1].time)) })}
            </p>
          )) : (
            <div data-sky-body className={skyNow ? 'mt-2' : ''}>
              <ol aria-label={i('sky.chart')} className="flex h-14 items-end gap-0.5">
                {skyHours.map(h => {
                  const cloud = Math.round(h.cloudCover);
                  return (
                    <li key={h.time} title={`${time(Date.parse(h.time))}: ${cloud}%`} className="flex h-full min-w-0 flex-1 items-end">
                      <span
                        role="img"
                        aria-label={i('sky.hour', { time: time(Date.parse(h.time)), percent: cloud })}
                        style={{ height: `${Math.max(6, cloud)}%` }}
                        className={`block w-full rounded-lg ${cloud < 30 ? 'bg-emerald-500' : cloud < 60 ? 'bg-amber-500' : 'bg-slate-500'}`}
                      />
                    </li>
                  );
                })}
              </ol>
              <div className="mt-1 flex justify-between font-display tabular-nums text-[0.6875rem] tabular-nums opacity-60">
                <span>{time(Date.parse(skyHours[0].time))}</span>
                <span>{time(Date.parse(skyHours[skyHours.length - 1].time))}</span>
              </div>
            </div>
          ))}
        </Card>
      )}

      {parts.includes('tonight') && span && points.length > 1 && (
        <Card isDark={isDark} title={i('tonight.title', { name: displayName })} icon={Compass} aside={span.altNow === null ? null : i('tonight.now', { alt: Math.round(span.altNow) })} {...place('tonight')} className={`${place('tonight').className} xl:flex xl:max-h-80 xl:flex-1 xl:flex-col`}>
          {/* The curve takes what height is left and gives way first, below 680px, so the times under it stay on show. */}
          <div className="flex min-h-0 flex-col xl:flex-1 xl:[@media(max-height:679px)]:hidden">
            <AltitudeCurve points={points} nowMs={readAt} label={i('tonight.chart', { name: displayName })} startLabel={time(points[0].at)} endLabel={time(points[points.length - 1].at)} />
          </div>
          <dl className="mt-1 grid grid-cols-3 gap-2 text-xs">
            <div className="min-w-0">
              {/* A peak at the very end (or start) of the night is the curve being cut off, not a real top: say so instead of a time. */}
              {peakEdge ? (
                <>
                  <dt className={`opacity-70 ${MICRO_LABEL}`}>{i(peakEdge === 'dawn' ? 'tonight.highestAtDawn' : 'tonight.highestAtDusk')}</dt>
                  <dd className="font-medium tabular-nums">{Math.round(span.peakAlt)}°</dd>
                </>
              ) : (
                <>
                  <dt className={`opacity-70 ${MICRO_LABEL}`}>{i('tonight.peak', { alt: Math.round(span.peakAlt) })}</dt>
                  <dd className="font-medium tabular-nums">{time(span.peakAt)}</dd>
                </>
              )}
            </div>
            <div className="min-w-0">
              <dt className={`opacity-70 ${MICRO_LABEL}`}>
                <Tip text={i('tonight.limitHint', { alt: BEST_NOW_MIN_ALT })} focusable className="inline-flex cursor-help items-center gap-1">
                  {span.risesAt !== null ? i('tonight.rises') : span.dropsAt !== null ? i('tonight.drops') : i('tonight.above', { alt: BEST_NOW_MIN_ALT })}
                  <Info className="h-3 w-3 opacity-60" aria-hidden="true" />
                </Tip>
              </dt>
              <dd className={`font-medium tabular-nums ${span.dropsAt !== null || span.risesAt !== null ? '' : aboveNow ? 'text-emerald-500' : 'opacity-70'}`}>
                {span.risesAt !== null ? time(span.risesAt) : span.dropsAt !== null ? time(span.dropsAt) : i(aboveNow ? 'tonight.restOfNight' : 'tonight.notTonight')}
              </dd>
            </div>
            {nightEndMs !== null && (
              <div className="min-w-0">
                <dt className={`opacity-70 ${MICRO_LABEL}`}>{i('tonight.nightEnds')}</dt>
                <dd className="font-medium tabular-nums">
                  {time(nightEndMs)}
                  {darkLeftS !== null && <span className="font-normal opacity-60"> · {i('tonight.inTime', { time: formatDuration(darkLeftS) })}</span>}
                </dd>
              </div>
            )}
          </dl>
        </Card>
      )}

      {parts.includes('next') && alternatives.length > 0 && (
        <Card isDark={isDark} title={i('next.title')} icon={ListOrdered} {...place('next')}>
          <ul className="space-y-1">
            {alternatives.map(({ target }) => (
              <li key={target.id}>
                <Tip text={i('next.pickHint')} className="block">
                  <button
                    type="button"
                    onClick={() => onPick({ ra: target.ra, dec: target.dec, name: target.id })}
                    className={`flex w-full items-center gap-2 rounded-lg px-1 py-0.5 text-left text-xs transition ${isDark ? 'hover:bg-slate-800' : 'hover:bg-slate-100'}`}
                  >
                    <img src={getCatalogThumbnailUrl(target.id, target.majorAxisArcmin)} alt="" loading="lazy" className="h-6 w-6 shrink-0 rounded-lg bg-slate-950 object-cover" />
                    <span className="min-w-0 flex-1 truncate font-medium">{target.name || target.id}</span>
                    <span className="shrink-0 font-display tabular-nums opacity-70">{Math.round(target.altNow)}°</span>
                  </button>
                </Tip>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
