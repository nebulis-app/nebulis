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
import { useMemo, useState, type CSSProperties } from 'react';
import { Link } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import SunCalc from 'suncalc';
import { Map as MapIcon, Moon, RotateCcw, X, ExternalLink } from 'lucide-react';
import { PageHeader } from '../components/ui/PageHeader';
import { Select } from '../components/ui/Select';
import { buttonClass } from '../components/ui/buttonClass';
import { Pill } from '../components/filters/toolbarParts';
import { LocationPrompt } from '../components/LocationPrompt';
import { SkyDomeCanvas, type SkyCenterRequest, type SkyMoon } from '../components/skyMap/SkyDomeCanvas';
import { useTheme, type Theme } from '../hooks/useTheme';
import { useActiveSite } from '../hooks/useActiveSite';
import { useResolvedFov } from '../hooks/useResolvedFov';
import { getSkyDome, type SkyDomeObject, type SkyDomeStatus } from '../lib/api/catalog';
import { windowPrefsOf } from '../lib/imagingWindow';
import { buildTonightWindow } from '../lib/altaz';
import { plannerToday, nightWindowFor, timelineWindowFor } from '../lib/nightWindow';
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

  const muted = isDark ? 'text-slate-400' : 'text-slate-500';
  const card = `rounded-2xl border ${isDark ? 'border-slate-800 bg-slate-900' : 'border-slate-200 bg-white shadow-sm'}`;
  const statusLabel = (s: SkyDomeStatus) => t(`skyMap.status.${s}`);
  const timeLabel = formatHm(time, tz);
  const nowInside = night != null && now >= night.start && now <= night.end;

  const headerActions = (
    <>
      <button
        type="button"
        onClick={() => setCenterRequest({ x: 0, y: 0, zoom: 1, key: Date.now() })}
        className={buttonClass('secondary', 'md', isDark)}
      >
        <RotateCcw className="h-4 w-4" aria-hidden="true" />
        <span className="hidden sm:inline">{t('skyMap.resetView')}</span>
        <span className="sr-only sm:hidden">{t('skyMap.resetView')}</span>
      </button>
      <button
        type="button"
        onClick={toggleNight}
        aria-pressed={isNight}
        className={buttonClass(isNight ? 'quiet' : 'secondary', 'md', isDark)}
      >
        <Moon className="h-4 w-4" aria-hidden="true" />
        {t('skyMap.nightMode')}
      </button>
    </>
  );

  return (
    <div className="space-y-6">
      <PageHeader
        title={t('skyMap.title')}
        icon={MapIcon}
        subtitle={site?.name ? t('skyMap.subtitle', { site: site.name }) : t('skyMap.subtitleNoSite')}
        actions={hasLocation ? headerActions : undefined}
      />

      {!hasLocation && !siteLoading && (
        <LocationPrompt
          isDark={isDark}
          isNight={isNight}
          isSpace={isSpace}
          subText={muted}
          description={t('skyMap.locationPrompt')}
          invalidateKeys={[['sites'], ['active-site']]}
        />
      )}

      {hasLocation && (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
          <div className="min-w-0 space-y-4">
            <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('skyMap.filterLabel')}>
              {ALL_STATUSES.map(s => (
                <Pill
                  key={s}
                  active={filter[s]}
                  isDark={isDark}
                  onClick={() => setFilter(f => ({ ...f, [s]: !f[s] }))}
                >
                  <span aria-hidden="true" className={`inline-block h-2 w-2 ${statusSwatch(s, isNight)}`} />
                  {statusLabel(s)}
                  <span className="text-xs opacity-60" data-sky-count={s}>{formatNumber(states?.counts[s] ?? 0)}</span>
                </Pill>
              ))}
              <Pill active={showFov} isDark={isDark} kind="choice" onClick={() => setShowFov(v => !v)}>
                {t('skyMap.fov.show')}
              </Pill>
            </div>

            <div
              className={`relative mx-auto aspect-square w-full max-w-[min(100%,78vh)] overflow-hidden rounded-2xl border ${
                isDark ? 'border-slate-800' : 'border-slate-300'
              }`}
              data-sky-map
              data-sky-time={time.toISOString()}
              data-selected={selected?.id ?? ''}
            >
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
                  isDark={isDark}
                  labels={{
                    cardinals: [tc('compass8.n'), tc('compass8.e'), tc('compass8.s'), tc('compass8.w')],
                    ariaLabel: t('skyMap.canvasLabel', { site: site?.name ?? '', time: timeLabel }),
                  }}
                  centerRequest={centerRequest}
                  onSelect={i => select(i, false)}
                />
              )}
              {(isLoading || isError) && (
                <div className={`absolute inset-x-0 bottom-3 text-center text-xs ${muted}`} role="status">
                  {isError ? t('skyMap.loadFailed') : t('skyMap.loading')}
                </div>
              )}
            </div>
            <p className={`text-center text-xs ${muted}`}>{t('skyMap.hint')}</p>

            {night && (
              <TimeScrubber
                start={night.start}
                end={night.end}
                dark={night.dark}
                marks={night.marks}
                step={step}
                steps={steps}
                tz={tz}
                isDark={isDark}
                isNight={isNight}
                timeLabel={timeLabel}
                onStep={setStep}
                onNow={nowInside ? () => setStep(stepAtTime(night.start, night.end, new Date())) : null}
              />
            )}
            {sunMoon && (
              <p className={`text-xs ${muted}`} data-sky-moon>
                {sunMoon.moon.alt > 0
                  ? t('skyMap.moonUp', { percent: Math.round(sunMoon.moon.fraction * 100), alt: Math.round(sunMoon.moon.alt) })
                  : t('skyMap.moonDown', { percent: Math.round(sunMoon.moon.fraction * 100) })}
              </p>
            )}
          </div>

          <div className="space-y-4">
            {selected && selectedPos ? (
              <section className={`${card} p-5`} aria-label={selected.name} data-sky-panel>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className={`text-xs font-semibold uppercase tracking-wide ${muted}`}>{selected.id}</p>
                    <h2 className={`font-display text-lg font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{selected.name}</h2>
                  </div>
                  <button
                    type="button"
                    onClick={() => setSelectedId(null)}
                    aria-label={t('skyMap.panel.close')}
                    className={buttonClass('ghost', 'sm', isDark, 'px-2')}
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
                <dl className="mt-4 grid grid-cols-2 gap-x-4 gap-y-3 text-sm">
                  <Fact label={t('skyMap.panel.type')} value={selected.type || '—'} isDark={isDark} />
                  <Fact
                    label={t('skyMap.panel.magnitude')}
                    value={selected.magnitude != null ? formatNumber(selected.magnitude, { maximumFractionDigits: 1 }) : '—'}
                    isDark={isDark}
                  />
                  <Fact
                    label={t('skyMap.panel.altitude')}
                    value={`${formatNumber(selectedPos.alt, { maximumFractionDigits: 1 })}°`}
                    isDark={isDark}
                    testId="sky-panel-alt"
                  />
                  <Fact label={t('skyMap.panel.azimuth')} value={`${formatNumber(selectedPos.az, { maximumFractionDigits: 1 })}°`} isDark={isDark} />
                  <Fact label={t('skyMap.panel.status')} value={statusLabel(selected.status)} isDark={isDark} />
                  <Fact label={t('skyMap.panel.at')} value={timeLabel} isDark={isDark} />
                </dl>
                {selectedPos.alt < 0 ? (
                  <p className={`mt-3 text-xs ${muted}`}>{t('skyMap.panel.belowHorizon')}</p>
                ) : states?.state[selectedIndex] === OBJECT_BLOCKED ? (
                  <p className={`mt-3 text-xs ${muted}`}>{t('skyMap.panel.blocked')}</p>
                ) : null}

                {showFov && (
                  <div className="mt-4 space-y-3">
                    <p className={`text-xs ${muted}`}>
                      {t('skyMap.fov.rig', { rig: fov.label, width: formatFovDeg(fov.widthDeg), height: formatFovDeg(fov.heightDeg) })}
                    </p>
                    <label className={`block text-xs font-medium ${muted}`}>
                      {t('skyMap.fov.rotation', { deg: rotation })}
                      <input
                        type="range"
                        min={0}
                        max={179}
                        value={rotation}
                        onChange={e => setRotation(Number(e.target.value))}
                        className="nebulis-range mt-1 block"
                        style={rangeFill((rotation / 179) * 100)}
                      />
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

                <Link
                  to={`/object/${encodeURIComponent(selected.libraryObjectId ?? selected.id)}`}
                  className={buttonClass('secondary', 'md', isDark, 'mt-5 w-full')}
                >
                  <ExternalLink className="h-4 w-4" aria-hidden="true" />
                  {selected.libraryObjectId ? t('skyMap.panel.openObject') : t('skyMap.panel.openCatalog')}
                </Link>
              </section>
            ) : (
              <p className={`${card} p-5 text-sm ${muted}`}>{t('skyMap.panel.empty')}</p>
            )}

            <section className={`${card} p-5`} aria-labelledby="sky-mine-title">
              <h2 id="sky-mine-title" className={`font-display text-[0.875rem] font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>
                {t('skyMap.list.title', { time: timeLabel })}
              </h2>
              {mineUp.length === 0 ? (
                <p className={`mt-2 text-sm ${muted}`}>{t('skyMap.list.empty')}</p>
              ) : (
                <ul className="mt-3 max-h-80 space-y-1 overflow-y-auto" data-sky-list>
                  {mineUp.map(({ o, index, alt, az, blocked }) => (
                    <li key={o.id}>
                      <button
                        type="button"
                        onClick={() => select(index, true)}
                        aria-pressed={o.id === selectedId}
                        data-sky-object={o.id}
                        data-alt={alt.toFixed(2)}
                        data-az={az.toFixed(2)}
                        className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-left text-sm transition-colors ${
                          o.id === selectedId
                            ? isDark ? 'bg-slate-800 text-white' : 'bg-slate-100 text-slate-900'
                            : isDark ? 'text-slate-300 hover:bg-slate-800/60' : 'text-slate-700 hover:bg-slate-50'
                        } ${blocked ? 'opacity-60' : ''}`}
                      >
                        <span aria-hidden="true" className={`inline-block h-2 w-2 shrink-0 ${statusSwatch(o.status, isNight)}`} />
                        <span className="min-w-0 flex-1 truncate">{o.name}</span>
                        <span className={`shrink-0 text-xs tabular-nums ${muted}`}>
                          {t('skyMap.list.alt', { alt: Math.round(alt) })}
                        </span>
                      </button>
                    </li>
                  ))}
                </ul>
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
}

/**
 * The night under the map: sunset to sunrise, painted with the same twilight gradient as the planner's timeline,
 * the site's imaging window outlined, and the twilight boundaries marked. The range input under it is the control,
 * so the keyboard and a phone's own slider handling both work.
 */
function TimeScrubber({ start, end, dark, marks, step, steps, tz, isDark, isNight, timeLabel, onStep, onNow }: ScrubberProps) {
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
      </p>
      {dark && (
        <p className={`text-xs ${muted}`}>
          {t('skyMap.marks.imagingWindowRange', { from: formatHm(dark.start, tz), to: formatHm(dark.end, tz) })}
        </p>
      )}
    </div>
  );
}
