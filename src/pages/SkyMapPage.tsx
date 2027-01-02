/**
 * The sky map (/sky): tonight's sky over the active site as a dome, with what the user has imaged, what is on the
 * wishlist and the rest of the catalog, a scrubber across the night, the Sun and the Moon with its glare, the
 * site's horizon, and the active telescope's field on a selected target.
 *
 * All positions are worked out in the browser (src/lib/skyProjection.ts) from one site-independent list the
 * server sends (GET /catalog/skydome) and the bundled stars, so moving the scrubber or switching site asks the
 * server nothing, and no outside service is called.
 *
 * The canvas is drawn by SkyDomeCanvas. This page owns the state that changes with a decision (the time step,
 * the filter, the selection, the camera frame); pan and zoom stay inside the canvas so they never re-render it.
 * The list of the user's objects in the sky, beside the map, is the same selection by keyboard and screen reader.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import SunCalc from 'suncalc';
import { ArrowLeft, ChevronsDownUp, ChevronsLeft, ChevronsRight, ChevronsUpDown, Download, ExternalLink, Layers, Map as MapIcon, Maximize, Minimize, Pause, Play, RotateCcw, Search, Telescope, X } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Tip } from '../components/ui/Tip';
import { Select } from '../components/ui/Select';
import { buttonClass } from '../components/ui/buttonClass';
import { Pill } from '../components/filters/toolbarParts';
import { LocationPrompt } from '../components/LocationPrompt';
import { QueryFailure } from '../components/ui/QueryFailure';
import type { UniverseObject } from '../components/skyMap/UniverseCanvas';
import { DistanceStrip, UniverseMinimap, UniverseView } from '../components/skyMap/UniverseView';
import { StellariumSky, type StellariumCenterRequest, type StellariumLayers, type StellariumRig, type StellariumSelection } from '../components/skyMap/StellariumSky';
import { skyPalette } from '../components/skyMap/skyPalette';
import { universePalette } from '../components/skyMap/universePalette';
import { formatDistance, homeView, mapPointOf, type FlyRequest, type ViewBox } from '../lib/galaxy';
import { useTheme } from '../hooks/useTheme';
import { useActiveSite } from '../hooks/useActiveSite';
import { listTelescopes } from '../lib/api/telescopes';
import { getSkyDome, type SkyDomeObject, type SkyDomeStatus } from '../lib/api/catalog';
import { getCatalogThumbnailUrl } from '../lib/catalogImage';
import { windowPrefsOf } from '../lib/imagingWindow';
import { buildTonightWindow } from '../lib/altaz';
import { localDateKey, plannerToday, nightWindowFor, timelineWindowFor } from '../lib/nightWindow';
import { twilightMarksFor, twilightGradientCss } from '../lib/plannerNight';
import { moonThresholdForIllumination } from '../lib/moonProximity';
import {
  autoMosaicForObject, customRigOptionId, CUSTOM_RIG_PREFIX, formatFovDeg, FOV_PROFILES, mosaicCoverageDeg, objectExtentArcmin, readFovSetup,
  readSavedCustomRigs, resolveFov, telescopeProfileOptionId, writeFovSetup, type FovSetup,
} from '../lib/telescopeFov';
import { formatHm } from '../lib/timeFormat';
import { formatNumber } from '../lib/formatLocale';
import { horizonMatrix, altAzFromMatrix, equatorialVector } from '../lib/skyProjection';
import { buildScene, projectScene, objectStates, frameAltAz, OBJECT_BLOCKED, OBJECT_HIDDEN } from '../lib/skyMapScene';
import {
  ALL_STATUSES, STATUS_FILTER_ALL, SCRUB_STEP_MINUTES, SKY_MAP_FOLDS_KEY, parseSkyMapFolds, scrubSteps, stepAtTime, darkStep, thumbPosition,
  timeAtStep, type SkyMapFolds, type SkyMapPanel, type StatusFilter, type ViewInsets,
} from '../lib/skyMapView';
import { useMediaQuery } from '../hooks/useMediaQuery';
import { SKY_MAP_CELLS } from '../lib/visibilityCheck';
import { setUiSetting } from '../lib/uiSettings';

const RAD = 180 / Math.PI;
const MOSAIC_OVERLAP = 0.1;
const MOSAIC_MAX = 6;

/** What Stellarium shows when the Sky view opens. */
const DEFAULT_STELLARIUM_LAYERS: StellariumLayers = {
  constellations: true, art: false, atmosphere: true, landscape: true, azGrid: false, eqGrid: false, dsos: true, milkyway: true, dss: true,
};
/** A product name, the same in every language. */
const STELLARIUM_NAME = 'Stellarium Web';
// Constellation art is left out: Stellarium's CDN refuses its pictures (403), so the switch would do nothing.
const STELLARIUM_LAYER_KEYS = (Object.keys(DEFAULT_STELLARIUM_LAYERS) as (keyof StellariumLayers)[]).filter(k => k !== 'art');

/**
 * Close a popover on Escape, on a press outside it, and when the sky takes focus: Stellarium is a frame, so a click on the map
 * never reaches this page as a press, but it blurs the window (the frame becomes the active element).
 */
function useDismiss(open: boolean, ref: { current: HTMLElement | null }, close: () => void) {
  useEffect(() => {
    if (!open) return;
    const onPress = (e: PointerEvent) => { if (ref.current && !ref.current.contains(e.target as Node)) close(); };
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close(); };
    const onBlur = () => { if (document.activeElement instanceof HTMLIFrameElement) close(); };
    document.addEventListener('pointerdown', onPress);
    document.addEventListener('keydown', onKey);
    window.addEventListener('blur', onBlur);
    return () => {
      document.removeEventListener('pointerdown', onPress);
      document.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', onBlur);
    };
  }, [open, ref, close]);
}

/** "M 31", "NGC224" and "m31" all compare equal. */
function nameKey(name: string): string {
  return name.toLowerCase().replace(/^name\s+/, '').replace(/\s+/g, '');
}

/** The filled part of a themed slider (index.css .nebulis-range), which follows the theme's tokens, red at night. */
function rangeFill(percent: number): CSSProperties {
  return { '--range-hi': `${percent}%` } as CSSProperties;
}

function readFolds(): SkyMapFolds {
  try {
    return parseSkyMapFolds(localStorage.getItem(SKY_MAP_FOLDS_KEY));
  } catch {
    return parseSkyMapFolds(null);
  }
}

/** The height of an element, kept up to date as it changes; pass the setter as the element's ref. */
function useHeight(): [number, (el: HTMLElement | null) => void] {
  const [el, setEl] = useState<HTMLElement | null>(null);
  const [height, setHeight] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => setHeight(el.getBoundingClientRect().height));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [el ? height : 0, setEl];
}

/** Where the Sun or Moon is, from SunCalc (azimuth from the south there, from the north here). */
function sunCalcAltAz(pos: { altitude: number; azimuth: number }) {
  return { alt: pos.altitude * RAD, az: (((pos.azimuth * RAD + 180) % 360) + 360) % 360 };
}

/** The pages that open the map, by their first path segment, with the name each has in the nav bar. */
const BACK_PAGE_KEYS: Record<string, string> = {
  '': 'nav.library',
  library: 'nav.library',
  projects: 'nav.projects',
  observations: 'nav.observations',
  planner: 'nav.planner',
  explore: 'nav.explore',
  catalogs: 'nav.catalogs',
  forecast: 'nav.forecast',
  control: 'nav.control',
  logbook: 'nav.logbook',
};

/** Where the back button goes: the page that opened the map, given as an in-app path in the link's state.
 *  Anything that is not a plain in-app path is ignored, so a crafted state cannot send the button elsewhere. */
function backTarget(from: string | undefined): { path: string; pageKey: string | null } | null {
  if (!from || !from.startsWith('/') || from.startsWith('//') || from.startsWith('/sky')) return null;
  const segment = from.split(/[?#]/)[0]?.split('/')[1] ?? '';
  return { path: from, pageKey: BACK_PAGE_KEYS[segment] ?? null };
}

export function SkyMapPage() {
  const { t } = useTranslation('planner');
  const { isDark, isNight, isSpace } = useTheme();
  const { site, loading: siteLoading, failed: siteFailed, queries: siteQueries } = useActiveSite();
  // The rig is the app-wide framing pick (Settings → Telescopes, or the Framing window), so a change here is the same one the
  // Planner's fit badges read.
  const { data: telescopes } = useQuery({ queryKey: ['telescopes'], queryFn: listTelescopes, staleTime: 60_000 });
  const [fovSetup, setFovSetup] = useState<FovSetup>(readFovSetup);
  const [savedRigs] = useState(readSavedCustomRigs);
  const fov = useMemo(() => resolveFov(fovSetup, telescopes), [fovSetup, telescopes]);
  const activeTelescopes = useMemo(() => (telescopes ?? []).filter(tel => !tel.archivedAt), [telescopes]);
  function pickRig(id: string) {
    const rig = id.startsWith(CUSTOM_RIG_PREFIX) ? savedRigs.find(r => r.id === id.slice(CUSTOM_RIG_PREFIX.length)) : undefined;
    const next = { ...fovSetup, profileId: id, custom: rig ? rig.optics : fovSetup.custom };
    writeFovSetup(next);
    setFovSetup(next);
  }

  const lat = site?.latitude ?? null;
  const lon = site?.longitude ?? null;
  const tz = site?.timezone || undefined;
  const hasLocation = lat != null && lon != null;

  const { data: dome, isLoading, isError } = useQuery({
    queryKey: ['skydome'],
    queryFn: getSkyDome,
    staleTime: 60_000,
  });

  // Tonight, as the planner means it: sunset to sunrise (with half an hour either side for the twilight), the
  // site's imaging window inside it, and the twilight boundaries for the scrubber's markers.
  const [now] = useState(() => new Date());
  // The clock the Now button follows, a minute at a time (a scrubber step is five), so it knows when the map is at now.
  const [clock, setClock] = useState(() => new Date());
  useEffect(() => {
    const id = window.setInterval(() => setClock(new Date()), 60_000);
    return () => window.clearInterval(id);
  }, []);
  const night = useMemo(() => {
    if (lat == null || lon == null) return null;
    const date = plannerToday(now, tz);
    const span = timelineWindowFor(date, lat, lon) ?? buildTonightWindow(now, tz);
    // Whole five minutes at both ends, so every step of the scrubber reads as a round time on the clock.
    const five = SCRUB_STEP_MINUTES * 60_000;
    return {
      start: new Date(Math.floor(span.start.getTime() / five) * five),
      end: new Date(Math.ceil(span.end.getTime() / five) * five),
      dark: nightWindowFor(date, lat, lon, windowPrefsOf(site)),
      marks: twilightMarksFor(date, lat, lon),
    };
    // The window settings are read off the site; its identity changes on every refetch.
  }, [lat, lon, tz, now, site?.darkness, site?.windowStartOffsetMin, site?.windowEndOffsetMin]); // eslint-disable-line react-hooks/exhaustive-deps

  // The scrubber opens on now when now is inside the night, otherwise at the start of the imaging window. It
  // starts over when the site (and so the night) changes.
  const nightKey = night ? `${site?.id}:${night.start.getTime()}` : '';
  const initialStep = () => {
    if (!night) return 0;
    const inside = now >= night.start && now <= night.end;
    return stepAtTime(night.start, night.end, inside ? now : night.dark?.start ?? night.start);
  };
  const [stepState, setStepState] = useState(() => ({ key: nightKey, step: initialStep() }));
  if (stepState.key !== nightKey) setStepState({ key: nightKey, step: initialStep() });
  const step = stepState.key === nightKey ? stepState.step : initialStep();
  const setStep = (s: number) => setStepState({ key: nightKey, step: s });
  const time = night ? timeAtStep(night.start, night.end, step) : now;
  const steps = night ? scrubSteps(night.start, night.end) : 1;

  const [filter, setFilter] = useState<StatusFilter>(STATUS_FILTER_ALL);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Off until the person asks for it: the frame is the telescope's field, a degree or two across, held at the middle of the map.
  const [showFov, setShowFov] = useState(false);
  const [rigOpen, setRigOpen] = useState(false);
  const rigRef = useRef<HTMLDivElement>(null);
  const layersRef = useRef<HTMLDivElement>(null);
  const [rotation, setRotation] = useState(0);
  const [mosaic, setMosaic] = useState({ cols: 1, rows: 1 });

  const scene = useMemo(() => buildScene(dome?.objects ?? []), [dome]);

  // The Universe view: the same objects, those with a known distance, where they are seen from above the Galaxy.
  // Sky is Stellarium's sky under the list, the card, the frame and the scrubber.
  const [mode, setMode] = useState<'sky' | 'universe'>('sky');
  const skyLike = mode === 'sky';
  const [stelLayers, setStelLayers] = useState<StellariumLayers>(DEFAULT_STELLARIUM_LAYERS);
  const [stelCenter, setStelCenter] = useState<StellariumCenterRequest | null>(null);
  const [stelReset, setStelReset] = useState(0);
  const [stelDeselect, setStelDeselect] = useState(0);
  const [engineSel, setEngineSel] = useState<StellariumSelection | null>(null);
  const [playing, setPlaying] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const closeRig = useCallback(() => setRigOpen(false), []);
  const closeLayers = useCallback(() => setLayersOpen(false), []);
  useDismiss(rigOpen, rigRef, closeRig);
  useDismiss(layersOpen, layersRef, closeLayers);
  const [query, setQuery] = useState('');
  const [fly, setFly] = useState<FlyRequest | null>(null);
  const [universeView, setUniverseView] = useState<ViewBox | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);

  // Each panel over the map folds to a small button, remembered across visits. The map is fitted to what the open
  // panels leave clear: below the top bar and, from md up where they float over it, above the bottom panel.
  const [folds, setFolds] = useState<SkyMapFolds>(readFolds);
  useEffect(() => {
    try {
      setUiSetting(SKY_MAP_FOLDS_KEY, JSON.stringify(folds));
    } catch {
      // Private browsing: the folds last for this visit only.
    }
  }, [folds]);
  const toggleFold = (panel: SkyMapPanel) => setFolds(f => ({ ...f, [panel]: !f[panel] }));
  const floating = useMediaQuery('(min-width: 768px)');
  // Opened from another page (the Explore tab, an object's popup): a round button in the corner leads back there.
  const location = useLocation();
  const cameFrom = backTarget((location.state as { from?: string } | null)?.from);
  const { t: tc } = useTranslation('common');
  const backLabel = cameFrom
    ? (cameFrom.pageKey ? t('skyMap.backTo', { page: tc(cameFrom.pageKey) }) : t('skyMap.back'))
    : '';
  const [topBarHeight, topBarRef] = useHeight();
  const [bottomHeight, bottomRef] = useHeight();
  // The minimap sits under the object card in the bottom right corner, so the card stops above it.
  const [minimapHeight, minimapRef] = useHeight();
  const insets = useMemo<ViewInsets>(() => ({
    top: topBarHeight ? topBarHeight + 20 : 64,
    right: 0,
    bottom: floating && bottomHeight ? bottomHeight + 28 : 12,
    left: 0,
  }), [topBarHeight, bottomHeight, floating]);
  const allUniverse = useMemo<UniverseObject[]>(() => scene.objects.flatMap(o => {
    const d = o.distanceLy;
    if (!d || !Number.isFinite(d) || d <= 0) return [];
    const sizeLy = o.sizeArcmin ? 2 * d * Math.tan((o.sizeArcmin / 60 / 2) * Math.PI / 180) : null;
    return [{ id: o.id, name: o.name, status: o.status, at: mapPointOf(o.ra, o.dec, d), distanceLy: d, sizeLy }];
  }), [scene]);
  const universeObjects = useMemo(() => allUniverse.filter(o => filter[o.status]), [allUniverse, filter]);
  const universeCounts = useMemo(() => {
    const c: Record<SkyDomeStatus, number> = { imaged: 0, wishlist: 0, catalog: 0 };
    for (const o of universeObjects) c[o.status]++;
    return c;
  }, [universeObjects]);
  // The canvas reports its view on every frame it draws; the page only re-renders when it really moved.
  const onUniverseView = useCallback((v: ViewBox) => {
    setUniverseView(prev => (prev && Math.abs(prev.cx - v.cx) < 1e-6 * (v.w / v.scale) && Math.abs(prev.cy - v.cy) < 1e-6 * (v.w / v.scale)
      && Math.abs(prev.scale / v.scale - 1) < 1e-6 && prev.w === v.w && prev.h === v.h ? prev : v));
  }, []);

  // Play runs the night forward, a five-minute step every 150 ms, and stops at its end.
  const atEnd = step >= steps;
  const running = playing && !atEnd && skyLike;
  useEffect(() => {
    if (!running) return;
    const id = window.setInterval(() => setStepState(st => ({ ...st, step: Math.min(steps, st.step + 1) })), 150);
    return () => window.clearInterval(id);
  }, [running, steps]);

  const matrix = useMemo(() => (hasLocation ? horizonMatrix(time, lat, lon) : null), [hasLocation, time, lat, lon]);
  const frame = useMemo(() => (matrix ? projectScene(scene, matrix) : null), [scene, matrix]);
  const horizonProfile = site?.horizonProfile?.length === 36 ? site.horizonProfile : null;
  const visibleSkyMap = site?.visibleSkyMap?.length === SKY_MAP_CELLS ? site.visibleSkyMap : null;
  const states = useMemo(
    () => (frame ? objectStates(scene, frame, filter, horizonProfile, visibleSkyMap) : null),
    [scene, frame, filter, horizonProfile, visibleSkyMap],
  );

  const selectedIndex = selectedId == null ? -1 : scene.objects.findIndex(o => o.id === selectedId);
  const selected: SkyDomeObject | null = selectedIndex >= 0 ? scene.objects[selectedIndex] : null;
  const selectedPos = selected && frame ? frameAltAz(frame.objects, selectedIndex) : null;

  const sunMoon = useMemo(() => {
    if (lat == null || lon == null) return null;
    const illum = SunCalc.getMoonIllumination(time);
    const moon = {
      ...sunCalcAltAz(SunCalc.getMoonPosition(time, lat, lon)),
      fraction: illum.fraction,
      phase: illum.phase,
      glareDeg: moonThresholdForIllumination(illum.fraction * 100),
    };
    return { sun: sunCalcAltAz(SunCalc.getPosition(time, lat, lon)), moon };
  }, [time, lat, lon]);

  // The user's own objects above the horizon, highest first: the map's keyboard and screen-reader twin.
  const mineUp = useMemo(() => {
    if (!frame || !states) return [];
    const out: { o: SkyDomeObject; index: number; alt: number; az: number; blocked: boolean }[] = [];
    scene.objects.forEach((o, index) => {
      if (o.status === 'catalog' || states.state[index] === OBJECT_HIDDEN) return;
      const { alt, az } = frameAltAz(frame.objects, index);
      out.push({ o, index, alt, az, blocked: states.state[index] === OBJECT_BLOCKED });
    });
    return out.sort((a, b) => b.alt - a.alt);
  }, [scene, frame, states]);

  function select(index: number, center: boolean) {
    if (index < 0) {
      setSelectedId(null);
      return;
    }
    const o = scene.objects[index];
    setSelectedId(o.id);
    if (!center) return;
    // Stellarium turns to the target and follows it as the scrubber moves. With the frame on, the view is sized to it.
    const grid = showFov ? mosaic : { cols: 1, rows: 1 };
    const cover = showFov ? mosaicCoverageDeg(fov, grid.cols, grid.rows, MOSAIC_OVERLAP) : { coverageWidthDeg: 0, coverageHeightDeg: 0 };
    const span = Math.max(cover.coverageWidthDeg, cover.coverageHeightDeg, (o.sizeArcmin ?? 0) / 60);
    setStelCenter({ ra: o.ra, dec: o.dec, fovDeg: Math.max(1, span * 3), key: Date.now() });
  }

  /** Turn the frame on, size its grid to the selected object and bring the object to the middle, under the frame. */
  function frameSelected() {
    if (!selected) return;
    const extent = objectExtentArcmin(null, selected.sizeArcmin, selected.minorSizeArcmin);
    const grid = extent ? autoMosaicForObject(fov, extent, MOSAIC_OVERLAP, MOSAIC_MAX) : { cols: 1, rows: 1 };
    setMosaic(grid);
    setShowFov(true);
    const cover = mosaicCoverageDeg(fov, grid.cols, grid.rows, MOSAIC_OVERLAP);
    const span = Math.max(cover.coverageWidthDeg, cover.coverageHeightDeg, (selected.sizeArcmin ?? 0) / 60);
    setStelCenter({ ra: selected.ra, dec: selected.dec, fovDeg: Math.max(1, span * 3), key: Date.now() });
  }

  // The telescope's frame, held at the middle of the map; Stellarium works out where its corners fall as the sky moves.
  const stelRig = useMemo<StellariumRig | null>(() => (
    mode === 'sky' && showFov
      ? { widthDeg: fov.widthDeg, heightDeg: fov.heightDeg, rotationDeg: rotation, cols: mosaic.cols, rows: mosaic.rows, overlap: MOSAIC_OVERLAP }
      : null
  ), [mode, showFov, fov.widthDeg, fov.heightDeg, rotation, mosaic.cols, mosaic.rows]);
  const stelPalette = useMemo(() => {
    const p = skyPalette(isNight, true);
    return { imaged: p.imaged, wishlist: p.wishlist, catalog: p.catalog, frame: isNight ? 'rgb(220,38,38)' : '#fbbf24' };
  }, [isNight]);
  const sceneByName = useMemo(() => {
    const m = new Map<string, number>();
    scene.objects.forEach((o, i) => {
      m.set(nameKey(o.id), i);
      m.set(nameKey(o.name), i);
    });
    return m;
  }, [scene]);
  // "Show on sky map" from an object's popup opens /sky?object=<id>: once the sky's objects are in, that one is
  // selected and centered in Sky, and the parameter goes, so a reload or Back does not pick it again.
  const [searchParams, setSearchParams] = useSearchParams();
  const wantedObject = searchParams.get('object');
  const [openedFromLink, setOpenedFromLink] = useState<string | null>(null);
  if (wantedObject && scene.objects.length > 0 && openedFromLink !== wantedObject) {
    // Adjusting state while rendering, once per link (React's pattern for state that follows a changing input).
    setOpenedFromLink(wantedObject);
    const index = sceneByName.get(nameKey(wantedObject)) ?? scene.objects.findIndex(o => o.libraryObjectId === wantedObject);
    if (index >= 0) {
      setMode('sky');
      // Arriving from a link is "show me this object", not "frame it": the telescope field stays off until the
      // Field pill turns it on.
      setShowFov(false);
      select(index, true);
    }
  }
  useEffect(() => {
    if (wantedObject && openedFromLink === wantedObject) {
      // The state stays, or the way back to the page that opened the map goes with the parameter.
      setSearchParams(params => { params.delete('object'); return params; }, { replace: true, state: location.state });
    }
  }, [wantedObject, openedFromLink, setSearchParams, location.state]);
  // Where the object picked in Stellarium is at the scrubber's time, worked out the way Sky places its objects.
  const engineSelPos = engineSel?.ra != null && engineSel.dec != null && matrix
    ? altAzFromMatrix(matrix, equatorialVector(engineSel.ra, engineSel.dec))
    : null;
  const selectedIdRef = useRef(selectedId);
  useEffect(() => { selectedIdRef.current = selectedId; });
  const onStelPick = useCallback((id: string) => {
    setEngineSel(null);
    // Clicking the selected object again lets it go: its frame, its ring, Stellarium's own marker and its card.
    if (id === selectedIdRef.current) {
      setSelectedId(null);
      setStelDeselect(k => k + 1);
      return;
    }
    setSelectedId(id);
  }, []);
  // Something Stellarium knows was clicked. When it is one of the sky map's objects (M 31 is M31), that object's own
  // card opens; anything else (a star, a planet) gets Stellarium's short card.
  const onEngineSelect = useCallback((sel: StellariumSelection | null) => {
    if (!sel) {
      setEngineSel(null);
      return;
    }
    const hit = sel.names.map(n => sceneByName.get(nameKey(n))).find(i => i != null);
    if (hit != null) {
      setEngineSel(null);
      setSelectedId(scene.objects[hit].id);
      return;
    }
    setEngineSel(sel);
    setSelectedId(null);
  }, [sceneByName, scene]);

  // The stage is a night sky whatever the app theme, like the canvases on it; the app's night theme keeps it red.
  const muted = isNight ? 'text-red-800' : 'text-slate-400';
  const strong = isNight ? 'text-red-500' : 'text-slate-100';
  const glass = `rounded-2xl border backdrop-blur-md ${isNight ? 'border-red-950 bg-black/80' : 'border-white/10 bg-slate-950/75'}`;
  const iconButton = (active = false) => `inline-flex h-10 w-9 shrink-0 items-center sm:w-10 justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 ${isNight ? 'focus-visible:ring-red-700' : 'focus-visible:ring-white/40'} disabled:opacity-40 ${
    active ? (isNight ? 'bg-red-900 text-red-200' : 'bg-white/15 text-white') : isNight ? 'text-red-600 hover:bg-red-950' : 'text-slate-300 hover:bg-white/10 hover:text-white'
  }`;
  const statusLabel = (s: SkyDomeStatus) => t(`skyMap.status.${s}`);
  const timeLabel = formatHm(time, tz);
  const nowInside = night != null && now >= night.start && now <= night.end;
  const distanceText = (ly: number) => formatDistance(ly, {
    ly: t('skyMap.universe.unit.ly'), kly: t('skyMap.universe.unit.kly'), Mly: t('skyMap.universe.unit.Mly'), Gly: t('skyMap.universe.unit.Gly'),
  }, formatNumber);

  const searchResults = useMemo(() => {
    const q = query.trim().toLowerCase().replace(/\s+/g, '');
    if (!q) return [];
    const rank: Record<SkyDomeStatus, number> = { imaged: 0, wishlist: 1, catalog: 2 };
    return scene.objects
      .map((o, index) => ({ o, index }))
      .filter(({ o }) => o.name.toLowerCase().replace(/\s+/g, '').includes(q) || o.id.toLowerCase().replace(/\s+/g, '').includes(q))
      .sort((a, b) => rank[a.o.status] - rank[b.o.status] || a.o.name.length - b.o.name.length)
      .slice(0, 8);
  }, [query, scene]);

  function pick(index: number) {
    setQuery('');
    const o = scene.objects[index];
    if (mode === 'universe') {
      const u = universeObjects.find(x => x.id === o.id);
      if (u) {
        selectUniverse(u);
        return;
      }
      setMode('sky');
    }
    select(index, true);
  }

  function selectUniverse(o: UniverseObject) {
    setSelectedId(o.id);
    setFly({ cx: o.at.x, cy: o.at.y, widthLy: Math.max(1_500, Math.min(o.distanceLy * 1.2, 5e9)), key: Date.now() });
  }

  // Sky asks its frame for the picture (the page cannot read a sandboxed frame), Universe reads its own canvas.
  const [snapshotKey, setSnapshotKey] = useState(0);
  function savePicture(blob: Blob | null, view: 'sky' | 'universe') {
    if (!blob) return;
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `nebulis-${view}-${localDateKey(time)}-${formatHm(time, tz).replace(/\D/g, '')}.png`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }
  function download() {
    if (mode === 'sky') { setSnapshotKey(k => k + 1); return; }
    const canvas = stageRef.current?.querySelector<HTMLCanvasElement>('canvas[data-universe-canvas]');
    canvas?.toBlob(blob => savePicture(blob, 'universe'));
  }

  // iPhone Safari has no element full screen; the button is left out there rather than doing nothing.
  const canFullscreen = typeof document !== 'undefined' && document.fullscreenEnabled === true;
  const [isFullscreen, setIsFullscreen] = useState(false);
  useEffect(() => {
    const onChange = () => setIsFullscreen(document.fullscreenElement != null && document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', onChange);
    return () => document.removeEventListener('fullscreenchange', onChange);
  }, []);

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageRef.current?.requestFullscreen?.();
  }

  const universeTitle = !universeView ? 'milkyWay'
    : universeView.w / universeView.scale < 300_000 ? 'milkyWay'
    : universeView.w / universeView.scale < 2e7 ? 'localGroup' : 'deepSky';
  const bottomTitle = skyLike ? t('skyMap.sky.title') : t(`skyMap.universe.title.${universeTitle}`);

  const legend = (forUniverse: boolean) => (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('skyMap.filterLabel')}>
      {ALL_STATUSES.map(s => (
        <Pill key={s} active={filter[s]} isDark onClick={() => setFilter(f => ({ ...f, [s]: !f[s] }))}>
          {forUniverse ? <UniverseSwatch status={s} isNight={isNight} /> : <StatusSwatch status={s} isNight={isNight} />}
          {statusLabel(s)}
          {forUniverse
            ? <span className="text-xs opacity-60">{formatNumber(universeCounts[s])}</span>
            : <span className="text-xs opacity-60" data-sky-count={s}>{formatNumber(states?.counts[s] ?? 0)}</span>}
        </Pill>
      ))}
    </div>
  );

  return (
    <div className={hasLocation ? '' : 'mx-auto max-w-[112.5rem] space-y-6 px-4 py-8 sm:px-6 lg:px-8'}>
      {!hasLocation && (
        <PageHeader title={t('skyMap.title')} icon={MapIcon} subtitle={site?.name ? t('skyMap.subtitle', { site: site.name }) : t('skyMap.subtitleNoSite')} />
      )}
      {!hasLocation && siteFailed && <QueryFailure queries={siteQueries} />}
      {!hasLocation && !siteLoading && !siteFailed && (
        <LocationPrompt
          isDark={isDark}
          isNight={isNight}
          isSpace={isSpace}
          subText={isDark ? 'text-slate-400' : 'text-slate-500'}
          description={t('skyMap.locationPrompt')}
          invalidateKeys={[['sites'], ['active-site']]}
        />
      )}

      {hasLocation && (
        <div ref={stageRef} className={`sky-stage group/stage relative p-3 md:p-0 ${isNight ? 'bg-black' : 'bg-[var(--sky-stage-bg)]'}`} data-sky-stage>
          {/* From md up the map is the whole window under the nav (65 px); on a phone it is a card with the panels
              following it. */}
          <div
            className={`relative h-[min(75dvh,44rem)] min-h-[26rem] overflow-hidden rounded-2xl border md:h-[calc(100dvh-4.0625rem-var(--safe-top))] md:min-h-[32rem] md:rounded-none md:border-0 group-[:fullscreen]/stage:h-dvh group-[:fullscreen]/stage:rounded-none group-[:fullscreen]/stage:border-0 ${
              isNight ? 'border-red-950 bg-black' : 'border-slate-800 bg-[var(--sky-stage-bg)]'
            }`}
          >
            {mode === 'sky' ? (
              <div className="absolute inset-0" data-stellarium-map data-sky-map data-sky-time={time.toISOString()} data-selected={selected?.id ?? ''}>
                <StellariumSky
                  lat={lat}
                  lon={lon}
                  objects={scene.objects}
                  filter={filter}
                  selectedId={selectedId}
                  time={time}
                  tiles={null}
                  rig={stelRig}
                  layers={stelLayers}
                  isNight={isNight}
                  palette={stelPalette}
                  centerRequest={stelCenter}
                  resetKey={stelReset}
                  deselectKey={stelDeselect}
                  snapshotKey={snapshotKey}
                  onSnapshot={png => savePicture(png, 'sky')}
                  ariaLabel={t('skyMap.canvasLabel', { site: site?.name ?? '', time: timeLabel })}
                  onPick={onStelPick}
                  onEngineSelect={onEngineSelect}
                />
              </div>
            ) : (
              <div className="absolute inset-0" data-universe data-selected={selected?.id ?? ''}>
                <UniverseView
                  insets={insets}
                  objects={universeObjects}
                  selectedId={selectedId}
                  isNight={isNight}
                  distance={distanceText}
                  flyRequest={fly}
                  onFly={r => setFly({ ...r, key: Date.now() })}
                  onSelect={id => setSelectedId(id)}
                  onView={onUniverseView}
                  view={universeView}
                />
              </div>
            )}

            {(isLoading || isError) && (
              <div className={`absolute inset-x-0 top-16 text-center text-xs ${muted}`} role="status">
                {isError ? t('skyMap.loadFailed') : t('skyMap.loading')}
              </div>
            )}

            {/* Top bar: the page's name, the mode and the tools, the search. */}
            <div ref={topBarRef} className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-wrap items-start justify-between gap-2 md:grid md:grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)]">
              <div className="pointer-events-auto flex min-w-0 items-start gap-2.5 md:justify-self-start">
                {cameFrom && (
                  <Link
                    to={cameFrom.path}
                    aria-label={backLabel}
                    title={backLabel}
                    className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-full border backdrop-blur-md transition ${isNight ? 'border-red-950 bg-black/80 text-red-400 hover:bg-red-950' : 'border-white/10 bg-slate-950/75 text-slate-200 hover:bg-white/10'}`}
                  >
                    <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                  </Link>
                )}
                <div className="min-w-0 pt-1.5">
                  <h1 className={`font-display text-base font-bold tracking-tight sm:text-lg ${strong}`}>{t('skyMap.title')}</h1>
                  <p className={`truncate text-[0.6875rem] ${muted}`}>{site?.name}</p>
                </div>
              </div>
              <div className={`pointer-events-auto order-last flex w-full items-center justify-center gap-0 sm:gap-1 md:order-none md:w-auto md:justify-self-center ${glass} rounded-full p-1`}>
                <div className="flex items-center" role="group" aria-label={t('skyMap.mode.label')}>
                  {(['sky', 'universe'] as const).map(m => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={mode === m}
                      onClick={() => { setMode(m); setEngineSel(null); }}
                      className={`h-10 rounded-full px-2.5 text-xs sm:px-3.5 font-semibold uppercase tracking-[0.14em] transition ${
                        mode === m
                          ? isNight ? 'bg-red-900 text-red-100' : 'bg-slate-100 text-slate-900'
                          : isNight ? 'text-red-600 hover:text-red-400' : 'text-slate-300 hover:text-white'
                      }`}
                      data-sky-mode={m}
                    >
                      {t(`skyMap.mode.${m}`)}
                    </button>
                  ))}
                </div>
                <span className={`mx-1 hidden h-5 w-px sm:block ${isNight ? 'bg-red-950' : 'bg-white/15'}`} aria-hidden="true" />
                {skyLike && night && (
                  <Tip text={running ? t('skyMap.tools.pause') : t('skyMap.tools.play')} describe={false} className="inline-flex">
                    <button type="button" className={iconButton(running)} onClick={() => { if (running) setPlaying(false); else { if (atEnd) setStep(0); setPlaying(true); } }} aria-pressed={running} aria-label={running ? t('skyMap.tools.pause') : t('skyMap.tools.play')}>
                      {running ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </Tip>
                )}
                <Tip text={t('skyMap.tools.download')} describe={false} className="inline-flex">
                  <button type="button" className={iconButton()} onClick={download} aria-label={t('skyMap.tools.download')}>
                    <Download className="h-4 w-4" aria-hidden="true" />
                  </button>
                </Tip>
                {mode === 'sky' && (
                  <div ref={rigRef} className="relative">
                    <Tip text={t('skyMap.fov.telescope')} describe={false} className="inline-flex">
                      <button type="button" className={iconButton(showFov)} onClick={() => setRigOpen(v => !v)} aria-expanded={rigOpen} aria-label={t('skyMap.fov.telescope')} data-sky-rig-button>
                        <Telescope className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </Tip>
                    {rigOpen && (
                      <div className={`absolute left-1/2 top-10 z-30 w-72 -translate-x-1/2 space-y-3 p-3 ${glass}`} data-sky-rig-panel>
                        <p className={`text-[0.625rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>{t('skyMap.fov.telescope')}</p>
                        <Pill active={showFov} isDark kind="choice" onClick={() => setShowFov(v => !v)}>
                          {t('skyMap.fov.show')}
                        </Pill>
                        <label className={`block text-xs font-medium ${muted}`}>
                          {t('skyMap.fov.pick')}
                          <Select size="sm" className="mt-1" value={fov.profileId} onChange={e => pickRig(e.target.value)}>
                            {activeTelescopes.length > 0 && (
                              <optgroup label={t('skyMap.fov.yours')}>
                                {activeTelescopes.flatMap(tel => (
                                  (tel.kind === 'other' || tel.kind === 'asiair') && tel.opticalConfigs.length > 0
                                    ? tel.opticalConfigs.map(cfg => (
                                      <option key={cfg.id} value={telescopeProfileOptionId(tel.id, cfg.id)}>{tel.name}: {cfg.name}</option>
                                    ))
                                    : [<option key={tel.id} value={telescopeProfileOptionId(tel.id)}>{tel.name}</option>]
                                ))}
                              </optgroup>
                            )}
                            <optgroup label={t('skyMap.fov.models')}>
                              {FOV_PROFILES.map(p => <option key={p.id} value={p.id}>{p.label}</option>)}
                            </optgroup>
                            {savedRigs.length > 0 && (
                              <optgroup label={t('skyMap.fov.saved')}>
                                {savedRigs.map(rig => <option key={rig.id} value={customRigOptionId(rig.id)}>{rig.name}</option>)}
                              </optgroup>
                            )}
                          </Select>
                        </label>
                        <p className={`text-xs ${muted}`}>
                          {t('skyMap.fov.rig', { rig: fov.label, width: formatFovDeg(fov.widthDeg), height: formatFovDeg(fov.heightDeg) })}
                        </p>
                        <label className={`block text-xs font-medium ${muted}`}>
                          {t('skyMap.fov.rotation', { deg: rotation })}
                          <input type="range" min={0} max={179} value={rotation} onChange={e => setRotation(Number(e.target.value))} className="nebulis-range mt-1 block" style={rangeFill((rotation / 179) * 100)} />
                        </label>
                        <div className="grid grid-cols-2 gap-3">
                          <label className={`text-xs font-medium ${muted}`}>
                            {t('skyMap.fov.columns')}
                            <Select size="sm" className="mt-1" value={mosaic.cols} onChange={e => setMosaic(m => ({ ...m, cols: Number(e.target.value) }))}>
                              {Array.from({ length: MOSAIC_MAX }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                            </Select>
                          </label>
                          <label className={`text-xs font-medium ${muted}`}>
                            {t('skyMap.fov.rows')}
                            <Select size="sm" className="mt-1" value={mosaic.rows} onChange={e => setMosaic(m => ({ ...m, rows: Number(e.target.value) }))}>
                              {Array.from({ length: MOSAIC_MAX }, (_, i) => <option key={i} value={i + 1}>{i + 1}</option>)}
                            </Select>
                          </label>
                        </div>
                        <p className={`text-xs ${muted}`}>{t('skyMap.fov.hint')}</p>
                      </div>
                    )}
                  </div>
                )}
                <div ref={layersRef} className="relative">
                  <Tip text={t('skyMap.tools.layers')} describe={false} className="inline-flex">
                    <button type="button" className={iconButton(layersOpen)} onClick={() => setLayersOpen(v => !v)} aria-expanded={layersOpen} aria-label={t('skyMap.tools.layers')}>
                      <Layers className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </Tip>
                  {layersOpen && (
                    <div className={`absolute left-1/2 top-10 z-30 w-64 -translate-x-1/2 space-y-3 p-3 ${glass}`}>
                      <p className={`text-[0.625rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>{t('skyMap.tools.layers')}</p>
                      {legend(mode === 'universe')}
                      {mode === 'sky' && (
                        <>
                          <p className={`text-[0.625rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>{t('skyMap.stellarium.layers')}</p>
                          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('skyMap.stellarium.layers')}>
                            {STELLARIUM_LAYER_KEYS.map(k => (
                              <Pill key={k} active={stelLayers[k]} isDark kind="choice" onClick={() => setStelLayers(l => ({ ...l, [k]: !l[k] }))}>
                                {t(`skyMap.stellarium.layer.${k}`)}
                              </Pill>
                            ))}
                          </div>
                        </>
                      )}
                      <button
                        type="button"
                        onClick={() => (mode === 'sky' ? setStelReset(k => k + 1) : setFly({ ...homeView((universeView?.w ?? 1200) - insets.left - insets.right, (universeView?.h ?? 800) - insets.top - insets.bottom), key: Date.now() }))}
                        className={buttonClass('secondary', 'sm', true, 'w-full')}
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        {t('skyMap.resetView')}
                      </button>
                    </div>
                  )}
                </div>
                {canFullscreen && (
                  <Tip text={isFullscreen ? t('skyMap.tools.exitFullscreen') : t('skyMap.tools.fullscreen')} describe={false} className="inline-flex">
                    <button type="button" className={iconButton(isFullscreen)} onClick={toggleFullscreen} aria-pressed={isFullscreen} aria-label={isFullscreen ? t('skyMap.tools.exitFullscreen') : t('skyMap.tools.fullscreen')}>
                      {isFullscreen ? <Minimize className="h-4 w-4" aria-hidden="true" /> : <Maximize className="h-4 w-4" aria-hidden="true" />}
                    </button>
                  </Tip>
                )}
              </div>
              <div className="pointer-events-auto relative w-full max-w-[18rem] sm:w-72 md:w-full md:justify-self-end">
                <label className="sr-only" htmlFor="sky-search">{t('skyMap.search.label')}</label>
                <div className={`flex h-10 items-center gap-2 rounded-full px-3.5 ${glass}`}>
                  <Search className={`h-4 w-4 shrink-0 ${muted}`} aria-hidden="true" />
                  <input
                    id="sky-search"
                    type="search"
                    value={query}
                    onChange={e => setQuery(e.target.value)}
                    onKeyDown={e => { if (e.key === 'Enter' && searchResults[0]) pick(searchResults[0].index); if (e.key === 'Escape') setQuery(''); }}
                    placeholder={t('skyMap.search.placeholder')}
                    className={`min-w-0 flex-1 bg-transparent text-sm outline-none ${isNight ? 'text-red-400 placeholder:text-red-900' : 'text-slate-100 placeholder:text-slate-500'}`}
                    autoComplete="off"
                  />
                </div>
                {searchResults.length > 0 && (
                  <ul className={`absolute inset-x-0 top-12 z-30 max-h-80 overflow-y-auto p-1 ${glass}`}>
                    {searchResults.map(({ o, index }) => (
                      <li key={o.id}>
                        <button type="button" onClick={() => pick(index)} className={`flex min-h-10 w-full items-center gap-2 rounded-xl px-2.5 py-2 text-left text-sm ${isNight ? 'text-red-400 hover:bg-red-950' : 'text-slate-200 hover:bg-white/10'}`}>
                          <StatusSwatch status={o.status} isNight={isNight} />
                          <span className="min-w-0 flex-1 truncate">{o.name}</span>
                          <span className={`shrink-0 text-xs ${muted}`}>{o.distanceLy ? distanceText(o.distanceLy) : o.id}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {/* Stellarium's own interface, which names it and its license, is hidden, so the credit stays on
                the map here (AGPL-3.0 asks that a changed copy keep showing its notices). */}
            {mode === 'sky' && (
              <p className={`absolute bottom-1.5 right-3 z-10 text-[0.6875rem] ${muted}`} data-stellarium-credit>
                {t('skyMap.stellarium.creditBy')}{' '}
                <a href="https://stellarium-web.org" target="_blank" rel="noopener noreferrer" className={`inline-block py-1 underline-offset-2 hover:underline ${isNight ? 'hover:text-red-500' : 'hover:text-slate-200'}`}>
                  {STELLARIUM_NAME}
                </a>
                <span aria-hidden="true"> · </span>
                <a href="https://github.com/Stellarium/stellarium-web-engine" target="_blank" rel="noopener noreferrer" className={`inline-block py-1 underline-offset-2 hover:underline ${isNight ? 'hover:text-red-500' : 'hover:text-slate-200'}`}>
                  {t('skyMap.stellarium.source')}
                </a>
              </p>
            )}

            {mode === 'universe' && (
              <div ref={minimapRef} className="absolute bottom-3 right-3 z-10 hidden md:block">
                {folds.minimap ? (
                  <FoldedPill isNight={isNight} iconEnd label={t('skyMap.fold.show', { panel: t('skyMap.universe.minimap') })} onClick={() => toggleFold('minimap')}>
                    {t('skyMap.universe.minimap')}
                  </FoldedPill>
                ) : (
                  <UniverseMinimap
                    view={universeView}
                    isNight={isNight}
                    onFly={r => setFly({ ...r, key: Date.now() })}
                    action={<FoldButton isNight={isNight} label={t('skyMap.fold.hide', { panel: t('skyMap.universe.minimap') })} onClick={() => toggleFold('minimap')} />}
                  />
                )}
              </div>
            )}
          </div>

          {/* The panels float over the map from md up; on a phone they follow it. */}
          <div className="mt-3 space-y-3 md:pointer-events-none md:absolute md:inset-0 md:mt-0 md:space-y-0">
            {skyLike && folds.mine && (floating ? (
              <div className="pointer-events-auto absolute left-0" style={{ top: insets.top - 8 }}>
                <EdgeTab side="left" isNight={isNight} label={t('skyMap.fold.show', { panel: t('skyMap.list.title') })} onClick={() => toggleFold('mine')}>
                  {t('skyMap.list.folded', { count: mineUp.length })}
                </EdgeTab>
              </div>
            ) : (
              <div className="flex justify-end">
                <FoldedPill isNight={isNight} iconEnd label={t('skyMap.fold.show', { panel: t('skyMap.list.title') })} onClick={() => toggleFold('mine')}>
                  {t('skyMap.list.folded', { count: mineUp.length })}
                </FoldedPill>
              </div>
            ))}
            {skyLike && !folds.mine && (
              <section className={`${glass} p-3 md:pointer-events-auto md:absolute md:left-3 md:w-60`} style={floating ? { top: insets.top - 8 } : undefined} aria-labelledby="sky-mine-title">
                {/* No time in the title: the bottom card says it, right under the map. */}
                <div className="-mr-1.5 -mt-1.5 flex items-center justify-between gap-2">
                  <h2 id="sky-mine-title" className={`text-[0.6875rem] font-semibold uppercase tracking-[0.14em] ${strong}`}>
                    {t('skyMap.list.title')}
                  </h2>
                  <FoldButton isNight={isNight} toward={floating ? 'left' : 'up'} label={t('skyMap.fold.hide', { panel: t('skyMap.list.title') })} onClick={() => toggleFold('mine')} />
                </div>
                {mineUp.length === 0 ? (
                  <p className={`mt-2 text-sm ${muted}`}>{t('skyMap.list.empty')}</p>
                ) : (
                  <ul className="mt-1 max-h-[min(40dvh,24rem)] space-y-0.5 overflow-y-auto" data-sky-list>
                    {mineUp.map(({ o, index, alt, az, blocked }) => (
                      <li key={o.id}>
                        <button
                          type="button"
                          onClick={() => select(index, true)}
                          aria-pressed={o.id === selectedId}
                          data-sky-object={o.id}
                          data-alt={alt.toFixed(2)}
                          data-az={az.toFixed(2)}
                          className={`flex min-h-9 w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-[0.8125rem] transition-colors ${
                            o.id === selectedId
                              ? isNight ? 'bg-red-950 text-red-300' : 'bg-white/15 text-white'
                              : isNight ? 'text-red-500 hover:bg-red-950/60' : 'text-slate-300 hover:bg-white/10'
                          } ${blocked ? 'opacity-60' : ''}`}
                        >
                          <StatusSwatch status={o.status} isNight={isNight} />
                          <span className="min-w-0 flex-1 truncate" title={o.name}>{o.name}</span>
                          <span className={`shrink-0 text-xs tabular-nums ${muted}`}>{t('skyMap.list.alt', { alt: Math.round(alt) })}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {mode === 'sky' && engineSel && !selected && (
              <section
                className={`${glass} p-4 md:pointer-events-auto md:absolute md:right-3 md:w-72`}
                style={floating ? { top: insets.top - 8 } : undefined}
                aria-label={engineSel.name ?? t('skyMap.stellarium.picked')}
                data-stellarium-card
              >
                <div className="-mr-2 -mt-2 flex items-start justify-between gap-1">
                  <div className="min-w-0 pt-2">
                    <p className={`text-[0.6875rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>{t('skyMap.stellarium.picked')}</p>
                    <h2 className={`font-display text-lg font-semibold ${strong}`}>{engineSel.name ?? '?'}</h2>
                  </div>
                  <Tip text={t('skyMap.panel.close')} describe={false} className="inline-flex">
                    <button type="button" onClick={() => setEngineSel(null)} aria-label={t('skyMap.panel.close')} className={foldButtonClass(isNight)}>
                      <X className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </Tip>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
                  {engineSel.type ? <Fact label={t('skyMap.panel.type')} value={engineSel.type} isDark /> : null}
                  {engineSel.vmag != null ? <Fact label={t('skyMap.panel.magnitude')} value={formatNumber(engineSel.vmag, { maximumFractionDigits: 1 })} isDark /> : null}
                  {engineSelPos ? <Fact label={t('skyMap.panel.altitude')} value={`${formatNumber(engineSelPos.alt, { maximumFractionDigits: 1 })}°`} isDark /> : null}
                  {engineSelPos ? <Fact label={t('skyMap.panel.azimuth')} value={`${formatNumber(engineSelPos.az, { maximumFractionDigits: 1 })}°`} isDark /> : null}
                  <Fact label={t('skyMap.panel.at')} value={timeLabel} isDark />
                </dl>
                {engineSel.names.length > 1 && (
                  <p className={`mt-3 text-xs ${muted}`}>
                    {t('skyMap.stellarium.otherNames')}: {engineSel.names.slice(1).join(', ')}
                  </p>
                )}
              </section>
            )}

            {selected && selectedPos && floating && folds.card && (
              <div className="pointer-events-auto absolute right-0" style={{ top: insets.top - 8 }}>
                <EdgeTab side="right" isNight={isNight} label={t('skyMap.fold.show', { panel: selected.name })} onClick={() => toggleFold('card')}>
                  {selected.name}
                </EdgeTab>
              </div>
            )}
            {selected && selectedPos && !(floating && folds.card) && (
              <section
                className={`${glass} p-4 md:pointer-events-auto md:absolute md:right-3 md:w-72 md:overflow-y-auto`}
                style={floating ? { top: insets.top - 8, maxHeight: `calc(100% - ${insets.top - 8 + Math.max(insets.bottom, mode === 'universe' && minimapHeight ? minimapHeight + 24 : 0)}px)` } : undefined}
                aria-label={selected.name}
                data-sky-panel
              >
                <div className="-mr-2 -mt-2 flex items-start justify-between gap-1">
                  <div className="min-w-0 pt-2">
                    <p className={`text-[0.6875rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>{selected.id}</p>
                    <h2 className={`font-display text-lg font-semibold ${strong}`}>{selected.name}</h2>
                  </div>
                  <div className="flex shrink-0 items-center">
                    <FoldButton isNight={isNight} folded={folds.card} toward={floating ? 'right' : 'up'} label={t(folds.card ? 'skyMap.fold.show' : 'skyMap.fold.hide', { panel: selected.name })} onClick={() => toggleFold('card')} />
                    <Tip text={t('skyMap.panel.close')} describe={false} className="inline-flex">
                      <button type="button" onClick={() => setSelectedId(null)} aria-label={t('skyMap.panel.close')} className={foldButtonClass(isNight)}>
                        <X className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </Tip>
                  </div>
                </div>
                {!folds.card && (<>
                <CatalogPreview key={selected.id} id={selected.id} sizeArcmin={selected.sizeArcmin} />
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
                  {selected.type ? <Fact label={t('skyMap.panel.type')} value={selected.type} isDark /> : null}
                  {selected.magnitude != null ? <Fact label={t('skyMap.panel.magnitude')} value={formatNumber(selected.magnitude, { maximumFractionDigits: 1 })} isDark /> : null}
                  {selected.distanceLy ? <Fact label={t('skyMap.panel.distance')} value={distanceText(selected.distanceLy)} isDark /> : null}
                  <Fact label={t('skyMap.panel.altitude')} value={`${formatNumber(selectedPos.alt, { maximumFractionDigits: 1 })}°`} isDark testId="sky-panel-alt" />
                  <Fact label={t('skyMap.panel.azimuth')} value={`${formatNumber(selectedPos.az, { maximumFractionDigits: 1 })}°`} isDark />
                  <Fact label={t('skyMap.panel.status')} value={statusLabel(selected.status)} isDark />
                  <Fact label={t('skyMap.panel.at')} value={timeLabel} isDark />
                </dl>
                {selectedPos.alt < 0 ? (
                  <p className={`mt-3 text-xs ${muted}`}>{t('skyMap.panel.belowHorizon')}</p>
                ) : states?.state[selectedIndex] === OBJECT_BLOCKED ? (
                  <p className={`mt-3 text-xs ${muted}`}>{t('skyMap.panel.blocked')}</p>
                ) : null}

                {skyLike && (
                  <button type="button" onClick={frameSelected} className={buttonClass('secondary', 'md', true, 'mt-4 w-full')}>
                    <Telescope className="h-4 w-4" aria-hidden="true" />
                    {t('skyMap.fov.frameObject')}
                  </button>
                )}

                <Link to={`/object/${encodeURIComponent(selected.libraryObjectId ?? selected.id)}`} className={buttonClass('secondary', 'md', true, 'mt-4 w-full')}>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  {selected.libraryObjectId ? t('skyMap.panel.openObject') : t('skyMap.panel.openCatalog')}
                </Link>
                </>)}
              </section>
            )}

            {folds.bottom ? (
              <div ref={bottomRef} className="flex justify-center md:absolute md:bottom-3 md:left-1/2 md:w-[min(46rem,calc(100%-22rem))] md:-translate-x-1/2">
                <FoldedPill isNight={isNight} iconEnd className="md:pointer-events-auto" label={t('skyMap.fold.show', { panel: bottomTitle })} onClick={() => toggleFold('bottom')}>
                  {skyLike ? `${bottomTitle} · ${timeLabel}` : bottomTitle}
                </FoldedPill>
              </div>
            ) : (
            <section ref={bottomRef} className={`${glass} px-4 py-2.5 md:pointer-events-auto md:absolute md:bottom-3 md:left-1/2 md:w-[min(46rem,calc(100%-22rem))] md:-translate-x-1/2`} aria-label={bottomTitle}>
              {skyLike ? (
                <div className="space-y-2" title={t('skyMap.hint')}>
                  {/* The time leads, so the card needs no title of its own. The fold button stays top right: on a phone
                      the pills wrap onto a row of their own below. */}
                  <div className="-mr-2 -mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="flex flex-1 items-center gap-2">
                      <span className={`whitespace-nowrap font-display text-base font-semibold tabular-nums ${strong}`} data-sky-time-label>
                        {t('skyMap.time.shownAt', { time: timeLabel })}
                      </span>
                      {/* Only once the map has left now: at now it would do nothing. */}
                      {night && nowInside && step !== stepAtTime(night.start, night.end, clock) && (
                        <button
                          type="button"
                          onClick={() => { setPlaying(false); setStep(stepAtTime(night.start, night.end, clock)); }}
                          className={buttonClass('secondary', 'sm', true)}
                        >
                          {t('skyMap.time.now')}
                        </button>
                      )}
                    </div>
                    <div className="order-last w-full md:order-none md:w-auto">{legend(false)}</div>
                    <FoldButton isNight={isNight} label={t('skyMap.fold.hide', { panel: bottomTitle })} onClick={() => toggleFold('bottom')} />
                  </div>
                  {night && (
                    <TimeScrubber
                      start={night.start}
                      end={night.end}
                      dark={night.dark}
                      marks={night.marks}
                      step={step}
                      steps={steps}
                      tz={tz}
                      isNight={isNight}
                      timeLabel={timeLabel}
                      onStep={s => { setPlaying(false); setStep(s); }}
                      moon={sunMoon && { percent: Math.round(sunMoon.moon.fraction * 100), alt: Math.round(sunMoon.moon.alt) }}
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-1.5" title={t('skyMap.hint')}>
                  {/* One row like the Sky card: where the view is and how wide, the filter, the fold button. The strip
                      needs no names of its stretches, since the title says which one the view is in. */}
                  <div className="-mr-2 -mt-1 flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="flex flex-1 flex-wrap items-baseline gap-x-3">
                      <p className={`whitespace-nowrap font-display text-base font-semibold ${strong}`}>{t(`skyMap.universe.title.${universeTitle}`)}</p>
                      <p className={`whitespace-nowrap text-xs tabular-nums ${muted}`}>
                        {t('skyMap.universe.across', { width: universeView ? distanceText(universeView.w / universeView.scale) : '' })}
                      </p>
                    </div>
                    <div className="order-last w-full md:order-none md:w-auto">{legend(true)}</div>
                    <FoldButton isNight={isNight} label={t('skyMap.fold.hide', { panel: bottomTitle })} onClick={() => toggleFold('bottom')} />
                  </div>
                  <DistanceStrip objects={universeObjects} view={universeView} isNight={isNight} distance={distanceText} onPick={selectUniverse} />
                  {universeObjects.length === 0 && <p className={`text-xs ${muted}`}>{t('skyMap.universe.noDistances')}</p>}
                </div>
              )}
            </section>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** The status marks of the filter pills and the list, in the canvas's own colors: a disc, a diamond, a ring. Night
 *  mode keeps them red, like the canvas. */
function StatusSwatch({ status, isNight }: { status: SkyDomeStatus; isNight: boolean }) {
  const color = skyPalette(isNight, true)[status];
  const shape = status === 'imaged' ? 'rounded-full' : status === 'wishlist' ? 'rotate-45' : 'rounded-full border';
  const style: CSSProperties = status === 'catalog' ? { borderColor: color } : { background: color };
  return <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 ${shape}`} style={style} />;
}

/** The Universe view's marks, as its canvas draws them: a disc, a dashed ring, a dot. */
function UniverseSwatch({ status, isNight }: { status: SkyDomeStatus; isNight: boolean }) {
  const color = universePalette(isNight).status[status];
  const style: CSSProperties = status === 'wishlist' ? { borderColor: color } : { background: color };
  return <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 rounded-full ${status === 'wishlist' ? 'border border-dashed' : ''}`} style={style} />;
}

/**
 * The catalog picture of the selected object (the downloaded pack's master, served by /catalog/:id/image), at the
 * top of the panel. Keyed by id by the caller, so a failed picture hides itself and the next object tries again.
 */
function CatalogPreview({ id, sizeArcmin }: { id: string; sizeArcmin: number | null }) {
  const [failed, setFailed] = useState(false);
  if (failed) return null;
  return (
    <img
      src={getCatalogThumbnailUrl(id, sizeArcmin, 576, 384)}
      alt=""
      loading="lazy"
      onError={() => setFailed(true)}
      data-testid="sky-panel-preview"
      className="mt-3 aspect-[3/2] w-full rounded-lg bg-slate-950 object-cover"
    />
  );
}

function Fact({ label, value, isDark, testId }: { label: string; value: string; isDark: boolean; testId?: string }) {
  return (
    <div className="min-w-0">
      <dt className={`text-[0.6875rem] font-semibold uppercase tracking-wide ${isDark ? 'text-slate-500' : 'text-slate-400'}`}>{label}</dt>
      <dd className={`truncate font-display ${isDark ? 'text-slate-100' : 'text-slate-800'}`} data-testid={testId}>{value}</dd>
    </div>
  );
}

interface ScrubberProps {
  start: Date;
  end: Date;
  dark: { start: Date; end: Date } | null;
  marks: ReturnType<typeof twilightMarksFor>;
  step: number;
  steps: number;
  tz: string | undefined;
  isNight: boolean;
  timeLabel: string;
  onStep: (step: number) => void;
  /** The Moon at the time shown: how much of it is lit and how high it is, in whole numbers. */
  moon: { percent: number; alt: number } | null;
}

/**
 * The night under the map: sunset to sunrise, painted with the same twilight gradient as the planner's timeline,
 * the site's imaging window outlined, and the twilight boundaries marked. The band is the slider: a range input
 * lies over it with a clear track, so the keyboard and a phone's own slider handling both work. Beside it, the two
 * facts that change from night to night, the imaging window and the Moon. The twilight times are the imaging
 * window's tooltip rather than a line of their own: on a phone sunset and the start of darkness are a few
 * millimeters apart on the band, and dark to dawn is usually the window itself.
 */
function TimeScrubber({ start, end, dark, marks, step, steps, tz, isNight, timeLabel, onStep, moon }: ScrubberProps) {
  const { t } = useTranslation('planner');
  const span = end.getTime() - start.getTime();
  const inside = (d: Date | null): d is Date => d != null && d >= start && d <= end;
  // Marks are drawn where the thumb goes for their step, so pressing one picks it. Dusk and dawn go to the first and
  // last step that is dark; their exact times are in the imaging window beside the bar.
  const ticks = [
    { at: marks.sunset, label: t('skyMap.marks.sunset'), toward: null },
    { at: marks.astroEnd, label: t('skyMap.marks.nightFalls'), toward: 'up' },
    { at: marks.astroStart, label: t('skyMap.marks.nightEnds'), toward: 'down' },
    { at: marks.sunrise, label: t('skyMap.marks.sunrise'), toward: null },
  ].filter((m): m is { at: Date; label: string; toward: 'up' | 'down' | null } => inside(m.at));
  const twilight = ticks.map(m => `${m.label} ${formatHm(m.at, tz)}`).join(' · ');
  const left = (atStep: number) => {
    const { percent, px } = thumbPosition(atStep / Math.max(1, steps));
    return `calc(${percent}% + ${px}px)`;
  };
  const stepOf = (d: Date, toward: 'up' | 'down' | null) => (toward ? darkStep(start, end, d, toward) : stepAtTime(start, end, d));
  const darkFrom = dark && darkStep(start, end, dark.start, 'up');
  const darkTo = dark && darkStep(start, end, dark.end, 'down');

  return (
    <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:gap-4">
      <div
        className="relative h-7 w-full shrink-0 overflow-hidden rounded-lg sm:w-auto sm:min-w-0 sm:flex-1"
        style={{ background: twilightGradientCss(marks, start.getTime(), span, 'to right', isNight, false) }}
      >
        {darkFrom != null && darkTo != null && (
          <div
            className={`pointer-events-none absolute inset-y-0 border-x ${isNight ? 'border-red-700/70' : 'border-accent-400/70'}`}
            style={{ left: left(darkFrom), width: `calc(${left(darkTo)} - ${left(darkFrom)})` }}
            aria-hidden="true"
          />
        )}
        {ticks.map(m => {
          const at = stepOf(m.at, m.toward);
          return (
            <div key={m.label} className={`pointer-events-none absolute inset-y-0 w-px ${isNight ? 'bg-red-900' : 'bg-slate-400/60'}`} style={{ left: left(at) }} aria-hidden="true" data-sky-mark data-step={at}>
              {/* Only dusk and dawn are named on the bar: sunset and sunrise are a few pixels from its ends. */}
              {m.toward && (
                <span className={`absolute top-1/2 -translate-y-1/2 whitespace-nowrap text-[10px] leading-none ${m.toward === 'up' ? 'left-1.5' : 'right-1.5'} ${isNight ? 'text-red-700' : 'text-white/70'}`}>
                  {m.label}
                </span>
              )}
            </div>
          );
        })}
        <input
          type="range"
          min={0}
          max={steps}
          step={1}
          value={step}
          onChange={e => onStep(Number(e.target.value))}
          aria-label={t('skyMap.time.label')}
          aria-valuetext={timeLabel}
          className="nebulis-scrub absolute inset-0"
          data-sky-scrubber
        />
      </div>
      <div className={`flex shrink-0 flex-wrap gap-x-3 gap-y-0.5 text-xs sm:flex-col sm:items-end ${isNight ? 'text-red-700' : 'text-slate-400'}`}>
        {dark ? (
          <Tip text={twilight} focusable>
            <span className="whitespace-nowrap tabular-nums" data-sky-window>
              {t('skyMap.marks.imagingShort', { from: formatHm(dark.start, tz), to: formatHm(dark.end, tz) })}
            </span>
          </Tip>
        ) : ticks.length > 0 && (
          <span className="whitespace-nowrap tabular-nums">{twilight}</span>
        )}
        {moon && (
          <Tip text={moon.alt > 0 ? t('skyMap.moonGlare') : null} focusable={moon.alt > 0}>
            <span className="whitespace-nowrap tabular-nums" data-sky-moon>
              {moon.alt > 0
                ? t('skyMap.moonShortUp', { percent: moon.percent, alt: moon.alt })
                : t('skyMap.moonShortDown', { percent: moon.percent })}
            </span>
          </Tip>
        )}
      </div>
    </div>
  );
}

function foldButtonClass(isNight: boolean): string {
  return `inline-flex h-9 w-9 shrink-0 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 ${
    isNight ? 'text-red-700 hover:bg-red-950 hover:text-red-500 focus-visible:ring-red-700' : 'text-slate-400 hover:bg-white/10 hover:text-white focus-visible:ring-white/40'
  }`;
}

/** Folds a panel over the map: `toward` is where it goes, the screen edge for a side panel, up for a stacked one. */
function FoldButton({ isNight, label, onClick, folded = false, toward = 'up' }: { isNight: boolean; label: string; onClick: () => void; folded?: boolean; toward?: 'up' | 'left' | 'right' }) {
  const Icon = toward === 'left' ? ChevronsLeft : toward === 'right' ? ChevronsRight : folded ? ChevronsUpDown : ChevronsDownUp;
  return (
    <Tip text={label} describe={false} className="inline-flex">
      <button type="button" onClick={onClick} aria-expanded={!folded} aria-label={label} className={foldButtonClass(isNight)} data-sky-fold>
        <Icon className="h-4 w-4" aria-hidden="true" />
      </button>
    </Tip>
  );
}

/** A side panel folded to the screen edge: a slim tab with its name running down it, and an arrow back in. */
function EdgeTab({ side, isNight, label, onClick, children }: { side: 'left' | 'right'; isNight: boolean; label: string; onClick: () => void; children: ReactNode }) {
  const Icon = side === 'left' ? ChevronsRight : ChevronsLeft;
  return (
    <Tip text={label} describe={false} className="inline-flex">
      <button
        type="button"
        onClick={onClick}
        aria-expanded={false}
        aria-label={label}
        className={`flex w-10 flex-col items-center gap-2 border py-3 backdrop-blur-md transition focus-visible:outline-none focus-visible:ring-2 ${
          side === 'left' ? 'rounded-r-xl border-l-0' : 'rounded-l-xl border-r-0'
        } ${
          isNight
            ? 'border-red-950 bg-black/80 text-red-500 hover:text-red-400 focus-visible:ring-red-700'
            : 'border-white/10 bg-slate-950/75 text-slate-200 hover:bg-slate-900/90 hover:text-white focus-visible:ring-white/40'
        }`}
        data-sky-unfold
        data-sky-edge={side}
      >
        <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
        {/* Reads top to bottom on the right edge, bottom to top on the left, the way spines of books do. */}
        <span className={`max-h-48 truncate text-xs font-medium [writing-mode:vertical-rl] ${side === 'left' ? 'rotate-180' : ''}`}>{children}</span>
      </button>
    </Tip>
  );
}

/** A folded panel: one glass button with its name, which opens it again. With `iconEnd` the arrow sits at the
 *  right end, where the open panel's fold button was. */
function FoldedPill({ isNight, label, onClick, children, iconEnd = false, className = '' }: { isNight: boolean; label: string; onClick: () => void; children: ReactNode; iconEnd?: boolean; className?: string }) {
  const icon = <ChevronsUpDown className="h-4 w-4 shrink-0" aria-hidden="true" />;
  return (
    <Tip text={label} describe={false} className="inline-flex max-w-full">
      <button
        type="button"
        onClick={onClick}
        aria-expanded={false}
        aria-label={label}
        className={`inline-flex h-10 max-w-full items-center gap-2 rounded-full border text-sm font-medium backdrop-blur-md transition focus-visible:outline-none focus-visible:ring-2 ${iconEnd ? 'pl-4 pr-[1.125rem]' : 'px-4'} ${className} ${
          isNight
            ? 'border-red-950 bg-black/80 text-red-500 hover:text-red-400 focus-visible:ring-red-700'
            : 'border-white/10 bg-slate-950/75 text-slate-200 hover:bg-slate-900/90 hover:text-white focus-visible:ring-white/40'
        }`}
        data-sky-unfold
      >
        {!iconEnd && icon}
        <span className="truncate">{children}</span>
        {iconEnd && icon}
      </button>
    </Tip>
  );
}
