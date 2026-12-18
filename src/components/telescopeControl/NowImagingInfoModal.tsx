import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { getPlannerCurve, getPlannerTargets, type DsoEntry, type PlannerTarget } from '../../lib/api/planner';
import { getActiveSite } from '../../lib/api/sites';
import { BEST_NOW_MIN_ALT } from '../../lib/bestNow';
import { altAz } from '../../lib/altaz';
import { ControlObjectModal, type ImageNowMosaic } from './ControlObjectModal';

interface Props {
  isDark: boolean;
  /** Catalog id of the object the telescope is on. */
  objectId: string;
  onClose: () => void;
  /** Image now and Framing & Mosaic in the popup. Left out for the object already being imaged. */
  imaging?: { busy: boolean; blockedReason: string | null; error: string | null; start: (target: PlannerTarget, mosaic: ImageNowMosaic) => void };
}

type CurvePoint = { time: string; alt: number; az: number };

/**
 * Tonight's figures for an object from its altitude curve, for when the Planner's list does not carry it (it holds only the best 60).
 * Rises and sets are where the curve crosses the site's minimum altitude; null when it stays above or below all night.
 */
function targetFromCurve(entry: DsoEntry, curve: CurvePoint[], minAlt: number, now: number): PlannerTarget {
  const points = curve.map(p => ({ at: Date.parse(p.time), alt: p.alt, az: p.az, time: p.time })).filter(p => Number.isFinite(p.at));
  let nearest = points[0];
  let peak = points[0];
  let risesAt: string | null = null;
  let setsAt: string | null = null;
  for (let i = 0; i < points.length; i++) {
    const p = points[i];
    if (Math.abs(p.at - now) < Math.abs((nearest?.at ?? Infinity) - now)) nearest = p;
    if (p.alt > (peak?.alt ?? -Infinity)) peak = p;
    const prev = points[i - 1];
    if (!prev) continue;
    if (risesAt === null && prev.alt < minAlt && p.alt >= minAlt) risesAt = p.time;
    if (prev.alt >= minAlt && p.alt < minAlt) setsAt = p.time;
  }
  return {
    id: entry.id,
    ngcName: entry.ngcName,
    name: entry.name,
    type: entry.type,
    typeCode: entry.typeCode,
    constellation: entry.constellation,
    magnitude: entry.magnitude,
    majorAxisArcmin: entry.majorAxisArcmin,
    minorAxisArcmin: entry.minorAxisArcmin,
    ra: entry.ra,
    dec: entry.dec,
    commonNames: entry.commonNames ?? [],
    aliases: entry.aliases,
    altNow: nearest?.alt ?? 0,
    azNow: nearest?.az ?? 0,
    maxAlt: peak?.alt ?? 0,
    maxAltTime: peak?.time ?? null,
    risesAt,
    setsAt,
    isInWishlist: false,
    isAlreadyImaged: false,
    libraryObjectId: null,
  };
}

/**
 * The same popup the Best now list opens, for one object by name: the one the telescope is on, or one picked in the search. Its tonight figures come from
 * the Planner's list when the object is in it, and from the object's own altitude curve when it is not.
 */
export function NowImagingInfoModal({ isDark, objectId, onClose, imaging }: Props) {
  // Figures are as of the moment the popup opened.
  const [openedAt] = useState(() => Date.now());
  // The same queries (and keys) as the Best now list and the tonight card, so they are usually cached already.
  const site = useQuery({ queryKey: ['active-site'], queryFn: getActiveSite, staleTime: 5 * 60_000 });
  const minAlt = site.data?.minAlt ?? BEST_NOW_MIN_ALT;
  const planner = useQuery({
    queryKey: ['control-best-now', minAlt],
    queryFn: () => getPlannerTargets({ minAlt, limit: 60 }),
    staleTime: 30_000,
    retry: false,
  });
  const curve = useQuery({
    queryKey: ['control-curve', objectId],
    queryFn: () => getPlannerCurve(objectId),
    staleTime: 10 * 60_000,
    retry: false,
  });

  const target = useMemo<PlannerTarget | null>(() => {
    const listed = planner.data?.targets.find(t => t.id === objectId);
    if (listed) return listed;
    const entry = curve.data?.entry;
    if (!entry || !Array.isArray(curve.data?.curve)) return null;
    const fromCurve = targetFromCurve(entry, curve.data.curve, minAlt, openedAt);
    // The curve covers only tonight, so in daytime its nearest point is not "now". Work that out from the site when there is one.
    const { latitude, longitude } = site.data ?? {};
    if (latitude == null || longitude == null) return fromCurve;
    const { alt, az } = altAz(entry.ra, entry.dec, latitude, longitude, new Date(openedAt));
    return { ...fromCurve, altNow: alt, azNow: az };
  }, [planner.data, curve.data, site.data, objectId, minAlt, openedAt]);

  if (!target) return null;
  const p = planner.data;
  return (
    <ControlObjectModal
      isDark={isDark}
      target={target}
      site={p?.observerLat != null && p.observerLon != null
        ? { lat: p.observerLat, lon: p.observerLon, timeZone: p.observerTimezone ?? undefined, moonIllumination: p.moonIllumination, minAlt }
        : null}
      imaging={imaging && { ...imaging, start: mosaic => imaging.start(target, mosaic) }}
      onClose={onClose}
    />
  );
}
