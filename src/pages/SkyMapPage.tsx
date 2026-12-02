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
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import SunCalc from 'suncalc';
import { Download, ExternalLink, Layers, Map as MapIcon, Maximize, Moon, Pause, Play, RotateCcw, Search, X } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { buttonClass } from '../components/ui/buttonClass';
import { Pill } from '../components/filters/toolbarParts';
import { LocationPrompt } from '../components/LocationPrompt';
import { SkyDomeCanvas, type SkyCenterRequest, type SkyMoon } from '../components/skyMap/SkyDomeCanvas';
import type { UniverseObject } from '../components/skyMap/UniverseCanvas';
import { DistanceStrip, UniverseMinimap, UniverseView } from '../components/skyMap/UniverseView';
import { formatDistance, homeView, mapPointOf, type FlyRequest, type ViewBox } from '../lib/galaxy';
import { useTheme, type Theme } from '../hooks/useTheme';
import { useActiveSite } from '../hooks/useActiveSite';
import { useResolvedFov } from '../hooks/useResolvedFov';
import { getSkyDome, type SkyDomeObject, type SkyDomeStatus } from '../lib/api/catalog';
import { windowPrefsOf } from '../lib/imagingWindow';
import { buildTonightWindow } from '../lib/altaz';
import { localDateKey, plannerToday, nightWindowFor, timelineWindowFor } from '../lib/nightWindow';
import { twilightMarksFor, twilightGradientCss } from '../lib/plannerNight';
import { moonThresholdForIllumination } from '../lib/moonProximity';
import { autoMosaicForObject, formatFovDeg, mosaicCoverageDeg, objectExtentArcmin } from '../lib/telescopeFov';
import { formatHm } from '../lib/timeFormat';
import { formatNumber } from '../lib/formatLocale';
import { frameTiles, horizonMatrix, projectAltAz, altAzFromMatrix, equatorialVector } from '../lib/skyProjection';
import { buildScene, projectScene, objectStates, frameAltAz, OBJECT_BLOCKED, OBJECT_HIDDEN } from '../lib/skyMapScene';
import {
  ALL_STATUSES, STATUS_FILTER_ALL, SCRUB_STEP_MINUTES, SKY_MAX_ZOOM, scrubSteps, stepAtTime, timeAtStep, type StatusFilter,
} from '../lib/skyMapView';
import { SKY_MAP_CELLS } from '../lib/visibilityCheck';

const RAD = 180 / Math.PI;
const MOSAIC_OVERLAP = 0.1;
const MOSAIC_MAX = 6;

/** The filled part of a themed slider (index.css .nebulis-range), which follows the theme's tokens, red at night. */
function rangeFill(percent: number): CSSProperties {
  return { '--range-hi': `${percent}%` } as CSSProperties;
}

/** Where the Sun or Moon is, from SunCalc (azimuth from the south there, from the north here). */
function sunCalcAltAz(pos: { altitude: number; azimuth: number }) {
  return { alt: pos.altitude * RAD, az: (((pos.azimuth * RAD + 180) % 360) + 360) % 360 };
}

export function SkyMapPage() {
  const { t } = useTranslation('planner');
  const { t: tc } = useTranslation('common');
  const { theme, setTheme, isDark, isNight, isSpace } = useTheme();
  const { site, loading: siteLoading } = useActiveSite();
  const fov = useResolvedFov();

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
  const [centerRequest, setCenterRequest] = useState<SkyCenterRequest | null>(null);
  const [showFov, setShowFov] = useState(true);
  const [rotation, setRotation] = useState(0);
  const [mosaic, setMosaic] = useState({ cols: 1, rows: 1 });
  // Night mode is the app's red-light theme. Turning it off goes back to the theme the user had.
  const [themeBeforeNight, setThemeBeforeNight] = useState<Theme>(theme === 'night' ? 'dark' : theme);

  const scene = useMemo(() => buildScene(dome?.objects ?? []), [dome]);

  // The Universe view: the same objects, those with a known distance, where they are seen from above the Galaxy.
  const [mode, setMode] = useState<'sky' | 'universe'>('sky');
  const [playing, setPlaying] = useState(false);
  const [layersOpen, setLayersOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [fly, setFly] = useState<FlyRequest | null>(null);
  const [universeView, setUniverseView] = useState<ViewBox | null>(null);
  const stageRef = useRef<HTMLDivElement>(null);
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
  const running = playing && !atEnd && mode === 'sky';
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
    const moon: SkyMoon = {
      ...sunCalcAltAz(SunCalc.getMoonPosition(time, lat, lon)),
      fraction: illum.fraction,
      phase: illum.phase,
      glareDeg: moonThresholdForIllumination(illum.fraction * 100),
    };
    return { sun: sunCalcAltAz(SunCalc.getPosition(time, lat, lon)), moon };
  }, [time, lat, lon]);

  // The camera frame sits on the selected target, so it moves with it as the scrubber turns the sky.
  const fovTiles = useMemo(() => {
    if (!showFov || !selected || !matrix) return null;
    return frameTiles({ ra: selected.ra, dec: selected.dec }, fov, rotation, { ...mosaic, overlap: MOSAIC_OVERLAP })
      .map(tile => tile.corners.map(c => {
        const { alt, az } = altAzFromMatrix(matrix, equatorialVector(c.ra, c.dec));
        return projectAltAz(alt, az);
      }));
  }, [showFov, selected, matrix, fov, rotation, mosaic]);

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
    const extent = objectExtentArcmin(null, o.sizeArcmin);
    const grid = extent ? autoMosaicForObject(fov, extent, MOSAIC_OVERLAP, MOSAIC_MAX) : { cols: 1, rows: 1 };
    setMosaic(grid);
    if (center && frame) {
      // Close enough that the frame (or the object, if bigger) spans about a quarter of the map: near the zenith
      // a degree is baseScale·zoom·π/360 pixels, and the dome is 0.45 of the map's side across, so the zoom is
      // 0.25 / (0.45 · span · π/360), about 64 / span. Kept between 3 and the map's limit.
      const cover = mosaicCoverageDeg(fov, grid.cols, grid.rows, MOSAIC_OVERLAP);
      const span = Math.max(cover.coverageWidthDeg, cover.coverageHeightDeg, (o.sizeArcmin ?? 0) / 60);
      const zoom = Math.max(3, Math.min(SKY_MAX_ZOOM, 64 / Math.max(span, 0.1)));
      setCenterRequest({ x: frame.objects[index * 3], y: frame.objects[index * 3 + 1], zoom, key: Date.now() });
    }
  }

  function toggleNight() {
    if (isNight) setTheme(themeBeforeNight);
    else {
      setThemeBeforeNight(theme);
      setTheme('night');
    }
  }

  // The stage is a night sky whatever the app theme, like the canvases on it; night mode keeps it red.
  const muted = isNight ? 'text-red-800' : 'text-slate-400';
  const strong = isNight ? 'text-red-500' : 'text-slate-100';
  const glass = `rounded-2xl border backdrop-blur-md ${isNight ? 'border-red-950 bg-black/80' : 'border-white/10 bg-slate-950/75'}`;
  const iconButton = (active = false) => `inline-flex h-8 w-8 items-center justify-center rounded-full transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white/40 disabled:opacity-40 ${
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

  function download() {
    const canvas = stageRef.current?.querySelector<HTMLCanvasElement>('canvas[data-sky-canvas], canvas[data-universe-canvas]');
    if (!canvas) return;
    canvas.toBlob(blob => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = `nebulis-${mode === 'sky' ? 'sky' : 'universe'}-${localDateKey(time)}-${formatHm(time, tz).replace(/\D/g, '')}.png`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    });
  }

  function toggleFullscreen() {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void stageRef.current?.requestFullscreen?.();
  }

  const universeTitle = !universeView ? 'milkyWay'
    : universeView.w / universeView.scale < 200_000 ? 'milkyWay'
    : universeView.w / universeView.scale < 2e7 ? 'localGroup' : 'deepSky';

  const legend = (forUniverse: boolean) => (
    <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('skyMap.filterLabel')}>
      {ALL_STATUSES.map(s => (
        <Pill key={s} active={filter[s]} isDark onClick={() => setFilter(f => ({ ...f, [s]: !f[s] }))}>
          <span aria-hidden="true" className={`inline-block h-2 w-2 ${forUniverse ? universeSwatch(s, isNight) : statusSwatch(s, isNight)}`} />
          {statusLabel(s)}
          {forUniverse
            ? <span className="text-xs opacity-60">{formatNumber(universeCounts[s])}</span>
            : <span className="text-xs opacity-60" data-sky-count={s}>{formatNumber(states?.counts[s] ?? 0)}</span>}
        </Pill>
      ))}
      {!forUniverse && (
        <Pill active={showFov} isDark kind="choice" onClick={() => setShowFov(v => !v)}>
          {t('skyMap.fov.show')}
        </Pill>
      )}
    </div>
  );

  return (
    <div className="space-y-6">
      {!hasLocation && (
        <PageHeader title={t('skyMap.title')} icon={MapIcon} subtitle={site?.name ? t('skyMap.subtitle', { site: site.name }) : t('skyMap.subtitleNoSite')} />
      )}
      {!hasLocation && !siteLoading && (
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
        <div ref={stageRef} className={`group/stage relative ${isNight ? '[&:fullscreen]:bg-black' : '[&:fullscreen]:bg-[#05070f]'}`} data-sky-stage>
          <div
            className={`relative h-[min(80dvh,56rem)] min-h-[30rem] overflow-hidden rounded-2xl border group-[:fullscreen]/stage:h-dvh group-[:fullscreen]/stage:rounded-none group-[:fullscreen]/stage:border-0 ${
              isNight ? 'border-red-950 bg-black' : 'border-slate-800 bg-[#05070f]'
            }`}
          >
            {mode === 'sky' ? (
              <div className="absolute inset-x-0 top-0 bottom-0 md:bottom-40" data-sky-map data-sky-time={time.toISOString()} data-selected={selected?.id ?? ''}>
                {frame && states && sunMoon && (
                  <SkyDomeCanvas
                    scene={scene}
                    frame={frame}
                    states={states.state}
                    selectedIndex={selectedIndex}
                    sun={sunMoon.sun}
                    moon={sunMoon.moon}
                    horizonProfile={horizonProfile}
                    visibleSkyMap={visibleSkyMap}
                    fovTiles={fovTiles}
                    isNight={isNight}
                    isDark
                    labels={{
                      cardinals: [tc('compass8.n'), tc('compass8.e'), tc('compass8.s'), tc('compass8.w')],
                      ariaLabel: t('skyMap.canvasLabel', { site: site?.name ?? '', time: timeLabel }),
                    }}
                    centerRequest={centerRequest}
                    onSelect={i => select(i, false)}
                  />
                )}
              </div>
            ) : (
              <div className="absolute inset-0" data-universe data-selected={selected?.id ?? ''}>
                <UniverseView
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
            <div className="pointer-events-none absolute inset-x-3 top-3 z-20 flex flex-wrap items-start justify-between gap-2">
              <div className="pointer-events-auto min-w-0 pt-1.5">
                <h1 className={`text-xs font-semibold uppercase tracking-[0.18em] ${strong}`}>{t('skyMap.title')}</h1>
                <p className={`truncate text-[0.6875rem] ${muted}`}>{site?.name}</p>
              </div>
              <div className={`pointer-events-auto order-last flex w-full items-center justify-center gap-1 sm:order-none sm:w-auto ${glass} rounded-full p-1`}>
                <div className="flex items-center" role="group" aria-label={t('skyMap.mode.label')}>
                  {(['sky', 'universe'] as const).map(m => (
                    <button
                      key={m}
                      type="button"
                      aria-pressed={mode === m}
                      onClick={() => setMode(m)}
                      className={`rounded-full px-3.5 py-1.5 text-xs font-semibold uppercase tracking-[0.14em] transition ${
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
                <span className={`mx-1 h-5 w-px ${isNight ? 'bg-red-950' : 'bg-white/15'}`} aria-hidden="true" />
                {mode === 'sky' && night && (
                  <button type="button" className={iconButton(running)} onClick={() => { if (running) setPlaying(false); else { if (atEnd) setStep(0); setPlaying(true); } }} aria-pressed={running} aria-label={running ? t('skyMap.tools.pause') : t('skyMap.tools.play')} title={running ? t('skyMap.tools.pause') : t('skyMap.tools.play')}>
                    {running ? <Pause className="h-4 w-4" aria-hidden="true" /> : <Play className="h-4 w-4" aria-hidden="true" />}
                  </button>
                )}
                <button type="button" className={iconButton()} onClick={download} aria-label={t('skyMap.tools.download')} title={t('skyMap.tools.download')}>
                  <Download className="h-4 w-4" aria-hidden="true" />
                </button>
                <div className="relative">
                  <button type="button" className={iconButton(layersOpen)} onClick={() => setLayersOpen(v => !v)} aria-expanded={layersOpen} aria-label={t('skyMap.tools.layers')} title={t('skyMap.tools.layers')}>
                    <Layers className="h-4 w-4" aria-hidden="true" />
                  </button>
                  {layersOpen && (
                    <div className={`absolute left-1/2 top-10 z-30 w-64 -translate-x-1/2 space-y-3 p-3 ${glass}`}>
                      <p className={`text-[0.625rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>{t('skyMap.tools.layers')}</p>
                      {legend(mode === 'universe')}
                      <button
                        type="button"
                        onClick={() => (mode === 'sky' ? setCenterRequest({ x: 0, y: 0, zoom: 1, key: Date.now() }) : setFly({ ...homeView(universeView?.w ?? 1200, universeView?.h ?? 800), key: Date.now() }))}
                        className={buttonClass('secondary', 'sm', true, 'w-full')}
                      >
                        <RotateCcw className="h-4 w-4" aria-hidden="true" />
                        {t('skyMap.resetView')}
                      </button>
                    </div>
                  )}
                </div>
                <button type="button" className={iconButton(isNight)} onClick={toggleNight} aria-pressed={isNight} aria-label={t('skyMap.nightMode')} title={t('skyMap.nightMode')}>
                  <Moon className="h-4 w-4" aria-hidden="true" />
                </button>
                <button type="button" className={iconButton()} onClick={toggleFullscreen} aria-label={t('skyMap.tools.fullscreen')} title={t('skyMap.tools.fullscreen')}>
                  <Maximize className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <div className="pointer-events-auto relative w-full max-w-[18rem] sm:w-72">
                <label className="sr-only" htmlFor="sky-search">{t('skyMap.search.label')}</label>
                <div className={`flex items-center gap-2 rounded-full px-3.5 py-2 ${glass}`}>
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
                  <ul className={`absolute inset-x-0 top-11 z-30 max-h-80 overflow-y-auto p-1 ${glass}`} role="listbox">
                    {searchResults.map(({ o, index }) => (
                      <li key={o.id}>
                        <button type="button" onClick={() => pick(index)} className={`flex w-full items-center gap-2 rounded-xl px-2.5 py-1.5 text-left text-sm ${isNight ? 'text-red-400 hover:bg-red-950' : 'text-slate-200 hover:bg-white/10'}`}>
                          <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 ${statusSwatch(o.status, isNight)}`} />
                          <span className="min-w-0 flex-1 truncate">{o.name}</span>
                          <span className={`shrink-0 text-xs ${muted}`}>{o.distanceLy ? distanceText(o.distanceLy) : o.id}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </div>

            {mode === 'universe' && (
              <div className="absolute bottom-3 right-3 z-10 hidden md:block">
                <UniverseMinimap view={universeView} isNight={isNight} onFly={r => setFly({ ...r, key: Date.now() })} />
              </div>
            )}
          </div>

          {/* The panels float over the map from md up; on a phone they follow it. */}
          <div className="mt-3 space-y-3 md:pointer-events-none md:absolute md:inset-0 md:mt-0 md:space-y-0">
            {mode === 'sky' && (
              <section className={`${glass} p-4 md:pointer-events-auto md:absolute md:left-3 md:top-20 md:w-64`} aria-labelledby="sky-mine-title">
                <h2 id="sky-mine-title" className={`text-[0.6875rem] font-semibold uppercase tracking-[0.14em] ${strong}`}>
                  {t('skyMap.list.title', { time: timeLabel })}
                </h2>
                {mineUp.length === 0 ? (
                  <p className={`mt-2 text-sm ${muted}`}>{t('skyMap.list.empty')}</p>
                ) : (
                  <ul className="mt-2 max-h-[min(40dvh,20rem)] space-y-0.5 overflow-y-auto" data-sky-list>
                    {mineUp.map(({ o, index, alt, az, blocked }) => (
                      <li key={o.id}>
                        <button
                          type="button"
                          onClick={() => select(index, true)}
                          aria-pressed={o.id === selectedId}
                          data-sky-object={o.id}
                          data-alt={alt.toFixed(2)}
                          data-az={az.toFixed(2)}
                          className={`flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-sm transition-colors ${
                            o.id === selectedId
                              ? isNight ? 'bg-red-950 text-red-300' : 'bg-white/15 text-white'
                              : isNight ? 'text-red-500 hover:bg-red-950/60' : 'text-slate-300 hover:bg-white/10'
                          } ${blocked ? 'opacity-60' : ''}`}
                        >
                          <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 ${statusSwatch(o.status, isNight)}`} />
                          <span className="min-w-0 flex-1 truncate">{o.name}</span>
                          <span className={`shrink-0 text-xs tabular-nums ${muted}`}>{t('skyMap.list.alt', { alt: Math.round(alt) })}</span>
                        </button>
                      </li>
                    ))}
                  </ul>
                )}
              </section>
            )}

            {selected && selectedPos && (
              <section className={`${glass} p-4 md:pointer-events-auto md:absolute md:right-3 md:top-20 md:max-h-[calc(100%-15rem)] md:w-72 md:overflow-y-auto`} aria-label={selected.name} data-sky-panel>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`text-[0.6875rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>{selected.id}</p>
                    <h2 className={`font-display text-lg font-semibold ${strong}`}>{selected.name}</h2>
                  </div>
                  <button type="button" onClick={() => setSelectedId(null)} aria-label={t('skyMap.panel.close')} className={buttonClass('ghost', 'sm', true, 'px-2')}>
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <dl className="mt-3 grid grid-cols-2 gap-x-4 gap-y-2.5 text-sm">
                  <Fact label={t('skyMap.panel.type')} value={selected.type || '—'} isDark />
                  <Fact label={t('skyMap.panel.magnitude')} value={selected.magnitude != null ? formatNumber(selected.magnitude, { maximumFractionDigits: 1 }) : '—'} isDark />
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

                {mode === 'sky' && showFov && (
                  <div className="mt-4 space-y-3">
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
                  </div>
                )}

                <Link to={`/object/${encodeURIComponent(selected.libraryObjectId ?? selected.id)}`} className={buttonClass('secondary', 'md', true, 'mt-4 w-full')}>
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  {selected.libraryObjectId ? t('skyMap.panel.openObject') : t('skyMap.panel.openCatalog')}
                </Link>
              </section>
            )}

            <section className={`${glass} px-4 py-3 md:pointer-events-auto md:absolute md:bottom-3 md:left-1/2 md:w-[min(46rem,calc(100%-20rem))] md:-translate-x-1/2`} aria-label={mode === 'sky' ? t('skyMap.title') : t(`skyMap.universe.title.${universeTitle}`)}>
              {mode === 'sky' ? (
                <div className="space-y-2" title={t('skyMap.hint')}>
                  <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
                    <p className={`font-display text-base font-semibold ${strong}`}>{t('skyMap.sky.title')}</p>
                    {legend(false)}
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
                      isDark
                      isNight={isNight}
                      timeLabel={timeLabel}
                      onStep={s => { setPlaying(false); setStep(s); }}
                      onNow={nowInside ? () => setStep(stepAtTime(night.start, night.end, new Date())) : null}
                      extra={sunMoon && (
                        <span data-sky-moon>
                          {sunMoon.moon.alt > 0
                            ? t('skyMap.moonUp', { percent: Math.round(sunMoon.moon.fraction * 100), alt: Math.round(sunMoon.moon.alt) })
                            : t('skyMap.moonDown', { percent: Math.round(sunMoon.moon.fraction * 100) })}
                        </span>
                      )}
                    />
                  )}
                </div>
              ) : (
                <div className="space-y-2">
                  <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
                    <p className={`font-display text-lg font-semibold ${strong}`}>{t(`skyMap.universe.title.${universeTitle}`)}</p>
                    <p className={`text-[0.625rem] font-semibold uppercase tracking-[0.14em] ${muted}`}>
                      {t('skyMap.universe.scale', { width: universeView ? distanceText(universeView.w / universeView.scale) : '' })}
                    </p>
                  </div>
                  {legend(true)}
                  <DistanceStrip objects={universeObjects} view={universeView} isNight={isNight} distance={distanceText} onPick={selectUniverse} />
                  {universeObjects.length === 0 && <p className={`text-xs ${muted}`}>{t('skyMap.universe.noDistances')}</p>}
                </div>
              )}
            </section>
          </div>
        </div>
      )}
    </div>
  );
}

/** The status marks of the filter pills and the list, matching the canvas: a disc, a diamond, a ring. Night mode
 *  keeps them in the red, like the canvas. */
function statusSwatch(status: SkyDomeStatus, isNight: boolean): string {
  if (status === 'imaged') return `rounded-full ${isNight ? 'bg-red-600' : 'bg-sky-400'}`;
  if (status === 'wishlist') return `rotate-45 ${isNight ? 'bg-red-500' : 'bg-amber-500'}`;
  return `rounded-full ring-1 ${isNight ? 'ring-red-800' : 'ring-slate-400'}`;
}

/** The Universe view's marks, as its canvas draws them: a gold disc, a dashed pink ring, a violet dot. */
function universeSwatch(status: SkyDomeStatus, isNight: boolean): string {
  if (isNight) return status === 'catalog' ? 'rounded-full bg-red-900' : status === 'wishlist' ? 'rounded-full ring-1 ring-red-600' : 'rounded-full bg-red-600';
  if (status === 'imaged') return 'rounded-full bg-[#f2c46d]';
  if (status === 'wishlist') return 'rounded-full border border-dashed border-[#f0a3c0]';
  return 'rounded-full bg-violet-400/80';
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
  isDark: boolean;
  isNight: boolean;
  timeLabel: string;
  onStep: (step: number) => void;
  onNow: (() => void) | null;
  /** Said at the end of the marks' line (the Moon). */
  extra?: ReactNode;
}

/**
 * The night under the map: sunset to sunrise, painted with the same twilight gradient as the planner's timeline,
 * the site's imaging window outlined, and the twilight boundaries marked. The range input under it is the control,
 * so the keyboard and a phone's own slider handling both work.
 */
function TimeScrubber({ start, end, dark, marks, step, steps, tz, isDark, isNight, timeLabel, onStep, onNow, extra }: ScrubberProps) {
  const { t } = useTranslation('planner');
  const span = end.getTime() - start.getTime();
  const pct = (d: Date) => Math.max(0, Math.min(100, ((d.getTime() - start.getTime()) / span) * 100));
  const inside = (d: Date | null): d is Date => d != null && d >= start && d <= end;
  const ticks = [
    { at: marks.sunset, label: t('skyMap.marks.sunset') },
    { at: marks.astroEnd, label: t('skyMap.marks.nightFalls') },
    { at: marks.astroStart, label: t('skyMap.marks.nightEnds') },
    { at: marks.sunrise, label: t('skyMap.marks.sunrise') },
  ].filter((m): m is { at: Date; label: string } => inside(m.at));
  const muted = isDark ? 'text-slate-400' : 'text-slate-500';

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-3">
        <span className={`text-sm font-medium ${isDark ? 'text-slate-200' : 'text-slate-700'}`} data-sky-time-label>
          {t('skyMap.time.shownAt', { time: timeLabel })}
        </span>
        {onNow && (
          <button type="button" onClick={onNow} className={buttonClass('ghost', 'sm', isDark)}>
            {t('skyMap.time.now')}
          </button>
        )}
      </div>
      <div
        className="relative h-6 overflow-hidden rounded-lg"
        style={{ background: twilightGradientCss(marks, start.getTime(), span, 'to right', isNight, !isDark) }}
        aria-hidden="true"
      >
        {dark && (
          <div
            className={`absolute inset-y-0 border-x ${isNight ? 'border-red-700/70' : 'border-accent-400/70'}`}
            style={{ left: `${pct(dark.start)}%`, width: `${pct(dark.end) - pct(dark.start)}%` }}
            title={t('skyMap.marks.imagingWindow')}
          />
        )}
        {ticks.map(m => (
          <div key={m.label} className={`absolute inset-y-0 w-px ${isNight ? 'bg-red-900' : 'bg-slate-400/60'}`} style={{ left: `${pct(m.at)}%` }} />
        ))}
        <div
          className={`absolute inset-y-0 w-0.5 ${isNight ? 'bg-red-500' : 'bg-white'}`}
          style={{ left: `calc(${(step / steps) * 100}% - 1px)` }}
        />
      </div>
      <input
        type="range"
        min={0}
        max={steps}
        step={1}
        value={step}
        onChange={e => onStep(Number(e.target.value))}
        aria-label={t('skyMap.time.label')}
        aria-valuetext={timeLabel}
        className="nebulis-range block"
        style={rangeFill((step / steps) * 100)}
        data-sky-scrubber
      />
      {/* The marks' names and times as one line that wraps, rather than labels under each tick: on a phone the
          sunset and the start of darkness are a few millimeters apart. */}
      <p className={`flex flex-wrap gap-x-3 gap-y-1 text-xs ${muted}`}>
        {ticks.map(m => (
          <span key={m.label} className="whitespace-nowrap">
            {m.label} <span className="tabular-nums">{formatHm(m.at, tz)}</span>
          </span>
        ))}
        {dark && (
          <span className="whitespace-nowrap">
            {t('skyMap.marks.imagingWindowRange', { from: formatHm(dark.start, tz), to: formatHm(dark.end, tz) })}
          </span>
        )}
        {extra}
      </p>
    </div>
  );
}
