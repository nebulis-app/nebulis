import type { BestResult } from './planner';
/**
 * Explore: client for /api/v1/explore. Every row already carries the
 * observer-specific visibility, so the UI does no astronomy of its own.
 */
import type { PlannerPreferences } from '../plannerPreferences';
import { fetchJSON } from './client';
import type { FitTag } from '../telescopeFov';

/** The client's resolved telescope field of view, sent so the server can say
 *  how each object fits and filter on "Fits my scope". */
export interface FovParam { widthDeg: number; heightDeg: number }

function fovParams(fov: FovParam | null | undefined): Record<string, number | undefined> {
  // Rounded so the same setup always produces the same query key and URL.
  return fov ? { fovW: Math.round(fov.widthDeg * 1000) / 1000, fovH: Math.round(fov.heightDeg * 1000) / 1000 } : {};
}

export type ExploreCategoryId =
  | 'showpieces'
  | 'galaxies'
  | 'galaxy-groups'
  | 'emission-nebulae'
  | 'planetary-nebulae'
  | 'supernova-remnants'
  | 'dark-reflection'
  | 'clusters';

/** A designation family. An object is in a catalog when any of its designations is, so M31 is in both `messier` and `ngc`. */
export type ExploreCatalogId = 'messier' | 'ngc' | 'ic' | 'caldwell' | 'sharpless';
export const EXPLORE_CATALOG_IDS: readonly ExploreCatalogId[] = ['messier', 'ngc', 'ic', 'caldwell', 'sharpless'];

export type ExploreVisibilityKind = 'tonight' | 'season' | 'low' | 'never';

export interface ExploreVisibility {
  kind: ExploreVisibilityKind;
  maxAlt: number;
  /** Month abbreviations ("Oct") bracketing the longest run above the site minimum. */
  bestFrom: string | null;
  bestTo: string | null;
  tonightMaxAlt: number | null;
}

export interface ExploreRow {
  id: string;
  name: string;
  designation: string;
  aliases: string[];
  /** Other common names, without the object's own name. Missing from a server older than the version that added it. */
  commonNames?: string[];
  type: string;
  typeCode: string;
  category: Exclude<ExploreCategoryId, 'showpieces'> | null;
  constellation: string | null;
  magnitude: number | null;
  majorAxisArcmin: number | null;
  ra: number;
  dec: number;
  thumbUrl: string;
  showpiece: number;
  isShowpiece: boolean;
  /** Null when the server has no observing location. */
  visibility: ExploreVisibility | null;
  tonightScore: number | null;
  /** The server's ranking and why; absent when not offered tonight, and on older servers. */
  best?: BestResult;
  /** How the object sits in the field of view the request carried; null when
   *  none was sent or the object's size is unknown. */
  fit: { tag: FitTag; fillRatio: number; mosaicCols?: number; mosaicRows?: number } | null;
  isInWishlist: boolean;
  isImaged: boolean;
  libraryObjectId: string | null;
}

export interface ExploreCategory {
  id: ExploreCategoryId;
  total: number;
  visibleHere: number;
  goodTonight: number;
}

export type ExploreSort = 'best' | 'tonight' | 'bright' | 'large' | 'number' | 'name';
export type ExploreVisibilityFilter = 'all' | 'here' | 'tonight';

export interface ExploreSearchResult {
  results: ExploreRow[];
  total: number;
  constellation: { name: string; count: number } | null;
  locationSet: boolean;
}

export interface ExploreBrowseResult {
  results: ExploreRow[];
  total: number;
  locationSet: boolean;
}

export interface GoodNight {
  /** Local calendar date (YYYY-MM-DD) of the evening the night begins. */
  date: string;
  score: number;
  maxAlt: number;
  visibleHours: number;
  /** When it is above the site's minimum in the dark. Absent from an older server. */
  visibleStart?: string;
  visibleEnd?: string;
  moonIllumination: number;
  moonVerdict: 'ok' | 'caution' | 'warning';
  minMoonSeparation: number | null;
  nightStart: string;
  nightEnd: string;
  isBest: boolean;
}

function qs(params: Record<string, string | number | boolean | null | undefined>): string {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '' || v === false) continue;
    p.set(k, String(v));
  }
  const s = p.toString();
  return s ? `?${s}` : '';
}

export const exploreSearch = (q: string, opts: { siteId?: string | null; limit?: number; fov?: FovParam | null; night?: string | null } = {}) =>
  fetchJSON<ExploreSearchResult>(`/explore/search${qs({ q, limit: opts.limit, siteId: opts.siteId, date: opts.night, ...fovParams(opts.fov) })}`);

export interface ExploreCatalogStats {
  id: ExploreCatalogId;
  total: number;
  visibleHere: number;
  goodTonight: number;
}

export interface ExploreCategoriesResult {
  locationSet: boolean;
  siteId: string | null;
  siteName: string;
  /** The night the counts were computed for (absent on older servers). */
  nightStart?: string | null;
  nightEnd?: string | null;
  observerTimezone?: string | null;
  categories: ExploreCategory[];
  catalogs: ExploreCatalogStats[];
}

export const getExploreCategories = (siteId?: string | null, night?: string | null) =>
  fetchJSON<ExploreCategoriesResult>(`/explore/categories${qs({ siteId, date: night })}`);

export const exploreBrowse = (opts: {
  category?: ExploreCategoryId | 'all';
  catalog?: ExploreCatalogId;
  q?: string;
  constellation?: string;
  sort?: ExploreSort;
  visibility?: ExploreVisibilityFilter;
  notImaged?: boolean;
  /** Keep only objects that fit one frame of `fov`. Needs `fov`. */
  fitsScope?: boolean;
  fov?: FovParam | null;
  /** The evening (YYYY-MM-DD) "up tonight" means; omitted is tonight. */
  night?: string | null;
  limit?: number;
  offset?: number;
  siteId?: string | null;
}) => {
  const { fov, notImaged, fitsScope, night, ...rest } = opts;
  return fetchJSON<ExploreBrowseResult>(`/explore/browse${qs({
    ...rest,
    notImaged: notImaged ? '1' : undefined,
    date: night,
    fitsScope: fitsScope && fov ? '1' : undefined,
    ...fovParams(fov),
  })}`);
};

export const getBestTonight = (opts: { siteId?: string | null; limit?: number; fov?: FovParam | null; night?: string | null } = {}) =>
  fetchJSON<{ results: ExploreRow[]; locationSet: boolean }>(`/explore/best-tonight${qs({ siteId: opts.siteId, limit: opts.limit, date: opts.night, ...fovParams(opts.fov) })}`);

/** One object's place in tonight's ranking; null when the night gives it nothing. */
export const getObjectBest = (objectId: string, siteId?: string | null) =>
  fetchJSON<{ best: BestResult | null }>(`/explore/best/${encodeURIComponent(objectId)}${qs({ siteId })}`);

/** Why a target suits one rig tonight (GET /explore/rig-tonight). Numbers only: the client words them. */
export interface RigTonightReason {
  fit: ExploreRow['fit'];
  /** When it is above the site minimum tonight. */
  usableFrom: string;
  usableTo: string;
  /** Hours up, the flip's pause taken off. */
  usableHours: number;
  /** When it crosses the meridian while up, for a rig that flips. */
  flip: { at: string; pauseMinutes: number } | null;
  band: 'broadband' | 'narrowband';
  /** The rig's filters in that band. */
  filters: string[];
  moonVerdict: 'ok' | 'caution' | 'warning';
  moonSeparation: number | null;
  /** The integration goal tonight serves. */
  goal: { filter: string | null; remainingSec: number } | null;
  nightsWithRig: number;
  inProgress: boolean;
}

export type RigTonightRow = ExploreRow & { rig: RigTonightReason };

export interface RigTonightTelescope {
  id: string;
  name: string;
  kind: string;
  configId: string | null;
  configName: string | null;
  /** Null when its field is unknown (an ASIAIR or other rig with no optical configuration). */
  fov: FovParam | null;
  narrowbandCapable: boolean;
  /** Minutes lost at the meridian flip, or null for a rig that does not flip. */
  flipPauseMinutes: number | null;
  filters: string[];
}

export interface RigTonightResult {
  locationSet: boolean;
  telescope: RigTonightTelescope;
  configs: { id: string; name: string; focalLengthMm: number }[];
  moonIllumination: number | null;
  results: RigTonightRow[];
}

/** The Planner preferences the rig row follows. */
export type RigTonightPreferences = Pick<PlannerPreferences, 'moonTolerance' | 'framing' | 'imaged' | 'avoidMeridian'>;

export const getRigTonight = (opts: { telescopeId: string; configId?: string | null; siteId?: string | null; limit?: number; night?: string | null; preferences?: RigTonightPreferences }) =>
  fetchJSON<RigTonightResult>(`/explore/rig-tonight${qs({
    telescopeId: opts.telescopeId,
    configId: opts.configId ?? undefined,
    siteId: opts.siteId,
    limit: opts.limit,
    date: opts.night,
    ...opts.preferences,
  })}`);

export const getNextGoodNights = (objectId: string, opts: { siteId?: string | null; days?: number } = {}) =>
  fetchJSON<{ locationSet: boolean; nights: GoodNight[]; timezone?: string }>(
    `/explore/next-good-nights/${encodeURIComponent(objectId)}${qs(opts)}`,
  );
