/**
 * ISS transits of the Moon and the Sun near the site (GET /sky-events/iss-transits): when, for how long, and where to
 * stand. The band is a few kilometers wide and moves by kilometers with the age of the orbital elements, so each
 * transit first says whether it can be seen from the site, then how far and which way to travel, draws the band on a
 * small sketch, and opens it on a real map. A transit predicted from old elements, or days ahead, is marked
 * preliminary and drops the tenths of a second. A solar transit carries the solar-filter warning.
 */
import { Suspense, useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Map as MapIcon, Moon, Orbit, Sun } from 'lucide-react';
import { getIssTransits, type IssTransit } from '../../lib/api/iss';
import { orbitAgeLabel } from './orbitAge';
import { formatDate } from '../../lib/formatLocale';
import { formatDistance, fromKm, radiusChoices, toKm, type DistanceUnit } from '../../lib/distance';
import { useDistanceUnit } from '../../hooks/useDistanceUnit';
import { formatHm } from '../../lib/timeFormat';
import { compassKey } from '../../lib/compass';
import { scaleBarKm, toLocalKm } from '../../lib/transitMap';
import { Select } from '../ui/Select';
import { Tip } from '../ui/Tip';
import { setUiSetting } from '../../lib/uiSettings';
import { lazyRoute } from '../../lib/chunkReload';

// The map library loads only when someone opens a transit on a map.
const IssTransitMapDialog = lazyRoute(() => import('./IssTransitMapDialog'));

const RADIUS_KEY = 'nebulis-iss-transit-radius';
/** A prediction is trusted to the tenth of a second only from orbit data this fresh, for a transit this close. */
const PRECISE_MAX_DATA_AGE_H = 24;
const PRECISE_MAX_AHEAD_MS = 48 * 3_600_000;

function readRadius(): number {
  try {
    const v = Number(localStorage.getItem(RADIUS_KEY));
    return Number.isInteger(v) && v >= 5 && v <= 300 ? v : 50;
  } catch { return 50; }
}

function dayLabel(iso: string, timeZone?: string): string {
  try {
    return formatDate(new Date(iso), { weekday: 'short', day: 'numeric', month: 'short', ...(timeZone ? { timeZone } : {}) });
  } catch {
    return formatDate(new Date(iso), { weekday: 'short', day: 'numeric', month: 'short' });
  }
}

/** "10:24:56.0": a transit lasts a second or two, so the tenths matter, unless the prediction is only preliminary
 *  ("10:24:56"). Seconds are the same in every zone. */
function timeWithSeconds(iso: string, tenths: boolean, timeZone?: string): string {
  const secs = (((Date.parse(iso) / 1000) % 60) + 60) % 60;
  // The seconds go straight after the minutes, so a 12-hour clock reads "8:07:53.3 AM".
  return formatHm(new Date(iso), timeZone).replace(/[:.]\d{2}(?!.*[:.]\d{2})/, m => `${m}:${tenths ? secs.toFixed(1).padStart(4, '0') : String(Math.floor(secs)).padStart(2, '0')}`);
}

function useNow(stepMs: number): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), stepMs);
    return () => clearInterval(id);
  }, [stepMs]);
  return now;
}

export function IssTransits({ siteId, isDark, timeZone }: { siteId: string | null; isDark: boolean; timeZone?: string }) {
  const { t } = useTranslation('forecast');
  const [radiusKm, setRadiusKm] = useState(readRadius);
  const unit = useDistanceUnit();
  const [mapKey, setMapKey] = useState<string | null>(null);
  const now = useNow(30_000);
  const { data, isLoading, isError } = useQuery({
    queryKey: ['iss-transits', siteId, radiusKm],
    queryFn: () => getIssTransits({ siteId, radiusKm, days: 7 }),
    staleTime: 10 * 60_000,
    retry: false,
  });
  const strong = isDark ? 'text-slate-100' : 'text-slate-800';
  const subtle = isDark ? 'text-slate-400' : 'text-slate-500';
  const card = isDark ? 'border-slate-800 bg-slate-900/60' : 'border-slate-200 bg-white';
  const warning = isDark ? 'text-accent-300' : 'text-accent-700';
  const footnote = 'text-slate-500';

  /** Whether it can be seen from the site, and if not how far to travel. */
  const reach = (tr: IssTransit) => {
    const values = {
      distance: formatDistance(tr.nearest.distanceKm, unit),
      travel: formatDistance(Math.max(0, tr.nearest.distanceKm - tr.bandHalfWidthKm), unit),
      dir: t(`issPasses.compass.${compassKey(tr.nearest.bearingDeg)}`),
      width: formatDistance(2 * tr.bandHalfWidthKm, unit),
    };
    return {
      verdict: t(tr.siteInBand ? 'issTransits.visible' : 'issTransits.notVisible'),
      detail: t(tr.siteInBand ? 'issTransits.inBand' : 'issTransits.travel', values),
    };
  };
  const keyOf = (tr: IssTransit) => `${tr.body}-${tr.time}`;
  const mapped = data?.transits.find(tr => keyOf(tr) === mapKey) ?? null;

  const countdown = (iso: string) => {
    const min = Math.max(0, Math.round((Date.parse(iso) - now) / 60_000));
    if (min < 60) return t('issTransits.inMinutes', { count: min });
    const h = Math.floor(min / 60);
    return h < 48 ? t('issTransits.inHours', { count: h, minutes: min % 60 }) : t('issTransits.inDays', { count: Math.floor(h / 24) });
  };

  return (
    <section data-iss-transits>
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h2 className={`flex items-center gap-2 font-display text-lg font-semibold ${strong}`}>
          <Orbit className="h-4 w-4 shrink-0" aria-hidden="true" />
          {t('issTransits.title')}
        </h2>
        <label className={`flex items-center gap-2 text-xs ${subtle}`}>
          {t('issTransits.radiusLabel')}
          <Select
            value={radiusKm}
            onChange={e => {
              const v = Number(e.target.value);
              setRadiusKm(v);
              try { setUiSetting(RADIUS_KEY, String(v)); } catch { /* not remembered */ }
            }}
            isDark={isDark} size="sm" className="w-auto"
          >
            {radiusChoices(radiusKm, unit).map(r => <option key={r.km} value={r.km}>{r.label}</option>)}
          </Select>
        </label>
      </div>
      <p className={`mb-3 text-xs ${subtle}`}>{t('issTransits.subtitle')}</p>

      {isLoading && <p className={`text-sm ${subtle}`}>{t('issTransits.loading')}</p>}
      {(isError || (data && !data.tle)) && <p className={`text-sm ${subtle}`}>{t('issPasses.unavailable')}</p>}
      {data?.tle && data.transits.length === 0 && <p className={`text-sm ${subtle}`}>{t('issTransits.none', { distance: formatDistance(data.radiusKm, unit, 0) })}</p>}

      {data && data.transits.length > 0 && data.site && (
        <ul className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {data.transits.map(tr => {
            const precise = (data.tle?.ageHours ?? 0) <= PRECISE_MAX_DATA_AGE_H && Date.parse(tr.time) - now <= PRECISE_MAX_AHEAD_MS;
            const { verdict, detail } = reach(tr);
            return (
              <li key={keyOf(tr)} className={`rounded-2xl border p-4 text-sm ${card}`} data-iss-transit={tr.body}>
                <div className="flex gap-3">
                  <TransitSketch transit={tr} site={{ lat: data.site.latitude, lon: data.site.longitude }} unit={unit} isDark={isDark} />
                  <div className="min-w-0 flex-1">
                    <div className={`flex flex-wrap items-center gap-1.5 font-medium ${strong}`}>
                      {tr.body === 'moon' ? <Moon className="h-4 w-4" aria-hidden="true" /> : <Sun className="h-4 w-4" aria-hidden="true" />}
                      {t(`issTransits.body.${tr.body}`)}
                      {!precise && (
                        <Tip text={t('issTransits.preliminaryTip')} focusable className="inline-flex">
                          <span className={`rounded-full px-2 py-0.5 text-[0.6875rem] font-medium ${isDark ? 'bg-slate-800 text-slate-300' : 'bg-slate-100 text-slate-600'}`}>
                            {t('issTransits.preliminary')}
                          </span>
                        </Tip>
                      )}
                    </div>
                    <p className={`tabular-nums ${strong}`}>
                      {dayLabel(tr.time, timeZone)} · {timeWithSeconds(tr.time, precise, timeZone)}
                    </p>
                    <p className={`text-xs tabular-nums ${subtle}`}>
                      {t('issTransits.durationAlt', { duration: tr.durationSec.toFixed(1), alt: Math.round(tr.bodyAltitude) })} · {countdown(tr.time)}
                    </p>
                    <p className={`mt-1.5 text-[0.8125rem] font-medium ${tr.siteInBand ? (isDark ? 'text-emerald-300' : 'text-emerald-700') : strong}`} data-transit-verdict>
                      {verdict}
                    </p>
                    <p className={`text-xs tabular-nums ${subtle}`}>{detail}</p>
                    <button
                      type="button"
                      onClick={() => setMapKey(keyOf(tr))}
                      className={`inline-flex min-h-9 items-center gap-1.5 text-left text-xs hover:underline ${isDark ? 'text-accent-400' : 'text-accent-700'}`}
                      data-transit-open
                    >
                      <MapIcon className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      {t('issTransits.openMap')}
                    </button>
                    {tr.body === 'sun' && (
                      <p className={`flex items-start gap-1.5 text-xs ${warning}`}>
                        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                        {t('issTransits.solarSafety')}
                      </p>
                    )}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      )}

      {data?.tle && (
        <p className={`mt-2 text-[0.6875rem] ${data.tle.stale ? warning : footnote}`}>
          {t('issTransits.recompute', { age: orbitAgeLabel(t, data.tle.ageHours) })}
        </p>
      )}

      {mapped && data?.site && (
        <Suspense fallback={null}>
          <IssTransitMapDialog
            transit={mapped}
            site={data.site}
            unit={unit}
            title={`${t(`issTransits.body.${mapped.body}`)} · ${dayLabel(mapped.time, timeZone)}`}
            summary={`${reach(mapped).verdict}. ${reach(mapped).detail}`}
            onClose={() => setMapKey(null)}
          />
        </Suspense>
      )}
    </section>
  );
}

/** A sketch of the band around the site, north up, with a scale bar. It works offline; the real map is one click away. */
function TransitSketch({ transit, site, unit, isDark }: { transit: IssTransit; site: { lat: number; lon: number }; unit: DistanceUnit; isDark: boolean }) {
  const { t } = useTranslation('forecast');
  const size = 112;
  const points = transit.centerline.map(p => toLocalKm(site, p));
  const nearest = toLocalKm(site, transit.nearest);
  // Show the site and the nearest point with room around them, at least twice the band.
  const extent = Math.max(Math.abs(nearest.x), Math.abs(nearest.y), transit.bandHalfWidthKm * 2, 5) * 1.6;
  const s = size / (2 * extent);
  const px = (p: { x: number; y: number }) => `${(size / 2 + p.x * s).toFixed(1)},${(size / 2 - p.y * s).toFixed(1)}`;
  // A round number in the unit being read.
  const bar = scaleBarKm(fromKm(2 * extent, unit));
  const line = points.map(px).join(' ');
  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      role="img"
      aria-label={t('issTransits.sketchLabel')}
      className={`shrink-0 rounded-lg ${isDark ? 'bg-slate-950' : 'bg-slate-50'}`}
      data-transit-map
    >
      <polyline points={line} fill="none" className="stroke-accent-500" strokeOpacity={0.28}
        strokeWidth={Math.max(2, 2 * transit.bandHalfWidthKm * s)} strokeLinejoin="round" strokeLinecap="round" />
      <polyline points={line} fill="none" className="stroke-accent-500" strokeWidth={1.2} />
      <circle cx={size / 2} cy={size / 2} r={3} className={isDark ? 'fill-slate-100' : 'fill-slate-900'} />
      <circle cx={size / 2 + nearest.x * s} cy={size / 2 - nearest.y * s} r={2.5} className="fill-emerald-500" />
      <text x={size - 8} y={12} fontSize={9} textAnchor="middle" className="fill-slate-500">N</text>
      <line x1={8} y1={size - 8} x2={8 + toKm(bar, unit) * s} y2={size - 8} className="stroke-slate-500" strokeWidth={1.5} />
      <text x={8} y={size - 12} fontSize={8} className="fill-slate-500">{`${bar} ${unit}`}</text>
    </svg>
  );
}
