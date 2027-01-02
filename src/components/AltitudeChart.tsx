import { useEffect, useId, useMemo, useRef, useState, useCallback } from 'react';
import type { PointerEvent as ReactPointerEvent } from 'react';
import SunCalc from 'suncalc';
import { useTranslation } from 'react-i18next';
import { computeAltitudeCurve, buildObservingWindow, peakAltitude } from '../lib/altaz';
import { computeMoonInterferenceCurve, type FilterBand, type MoonVerdict } from '../lib/moonProximity';
import { formatHm, formatHourLabel, hourOfDay, hourTicks } from '../lib/timeFormat';
import { useTheme } from '../hooks/useTheme';

type TFunc = (key: string, opts?: Record<string, unknown>) => string;

/** Astronomical twilight, in radians: the sun 18° below the horizon, the same
 *  mark lib/nightWindow.ts uses to call a window "dark". */
const SUN_DARK_ALT_RAD = (-18 * Math.PI) / 180;
/** Where it never gets that dark, the nautical night is the dark one, as for the imaging window. */
const SUN_NAUTICAL_ALT_RAD = (-12 * Math.PI) / 180;

interface AltitudeChartProps {
  /** The window the caption's peak is read from, when the page names that peak elsewhere too (the object page's "Climbs to"
   *  sentence reads it over the dark hours). Left out, the peak is the highest point of the chart's own window. */
  peakWithin?: { start: Date; end: Date };
  /** RA in decimal hours */
  ra: number;
  /** Dec in decimal degrees */
  dec: number;
  /** Observer latitude in decimal degrees */
  lat: number;
  /** Observer longitude in decimal degrees, east positive */
  lon: number;
  /** Minimum altitude line (degrees). Pulled from user settings. */
  minAlt?: number;
  /** Tonight's moon illumination (0-100). When given, a thin strip on the
   *  time axis shows where in the night the moon comes close enough to matter,
   *  so a wide bright gibbous doesn't have to be inferred from the altitude
   *  shape alone. Omitted entirely when this isn't provided. */
  moonIllumination?: number;
  /** What the object is shot through: narrowband tolerates a closer Moon, so the strip judges it by that
   *  threshold. Broadband when omitted, as for a page that is not about one object. */
  moonBand?: FilterBand;
  /** A line under the chart that says in words what the Moon strip shows (how close, for which band, between which
   *  hours), with a swatch in the strip's own color. Off by default: a dense layout may carry its own Moon line.
   *  On a `bare` chart it also gives the closest distance, and says so when the Moon is not up in the dark. */
  moonCaption?: boolean;
  /** IANA timezone for the noon-anchored window and time labels. Defaults to
   *  the viewing device's clock. */
  timeZone?: string;
  isDark: boolean;
  /**
   * Fired while the user scrubs the curve, with the time/alt/az under the
   * cursor (or null when the pointer leaves). Lets a parent sync another view
   * — e.g. rotate a sky preview to the scrubbed moment — to the chart.
   */
  onScrub?: (point: { time: Date; alt: number; az: number } | null) => void;
  /**
   * Fill the height the parent flex column leaves over, instead of hugging the
   * natural strip height. The extra room goes into the plot, so a chart sitting
   * in a row with taller content lines up with it rather than leaving dead
   * space between or around the cards. Off by default: standalone charts keep
   * their compact size.
   */
  fill?: boolean;
  /**
   * Width of the drawing's own coordinate space, which the SVG then scales to
   * its container. Every size in the chart (type, strokes, padding) is in
   * these units, so a narrow container with the default 560 shrinks all of it
   * to about half size. A caller that renders the chart narrow passes a
   * width near its real one to keep the text readable.
   */
  viewWidth?: number;
  /** Natural plot height in the same units as `viewWidth`. Lower it for a
   *  compact strip, such as the one in the object hero. */
  viewHeight?: number;
  /** Chart a given night instead of the coming one: any moment inside it.
   *  Turns off the live "now" marker, which belongs to tonight. */
  at?: Date;
  /** With `at`, the moment to read the altitude at (e.g. mid-session). The
   *  header then says how high the object was then, next to the night's peak. */
  focusAt?: Date;
  /** Spans to shade on the plot, such as when a session was imaged. */
  highlights?: { start: Date; end: Date }[];
  /** Color of the shading: green for time the frames prove was imaged,
   *  amber for a span only inferred from first and last timestamps. */
  highlightTone?: 'amber' | 'green';
  /** Parts of `highlights` to draw stronger, on top of them: of a night's imaging, the frames that are in the library. */
  strongHighlights?: { start: Date; end: Date }[];
  /**
   * Draw straight onto the surface behind it instead of in its own card, for a
   * hero that is dark in every theme: no box or border, the curve in the
   * accent color with a soft glow beneath it, faint gridlines, and the ends
   * of the plot fading out. Off by default, where the chart is a card of its own.
   */
  bare?: boolean;
}

/**
 * Compact 24-hour altitude chart for a fixed sky object.
 *
 * Computes altitude at 15-minute intervals across tonight's local noon-to-noon
 * window entirely client-side — no server round-trip. Renders as an SVG curve
 * with fixed 4-hour tick labels (12, 16, 20, 00, 04, 08, 12) and a marker
 * showing the object's current position.
 */
export function AltitudeChart({ peakWithin, ra, dec, lat, lon, minAlt, moonIllumination, moonBand, moonCaption = false, timeZone, isDark, onScrub, fill = false, viewWidth = 560, viewHeight = 160, at, focusAt, highlights, highlightTone = 'amber', strongHighlights, bare = false }: AltitudeChartProps) {
  const { t } = useTranslation('common');
  const { isNight } = useTheme();
  const atMs = at?.getTime();
  const { samples, start, end } = useMemo(() => {
    const { start, end } = buildObservingWindow(atMs != null ? new Date(atMs) : new Date(), lat, lon, timeZone);
    const samples = computeAltitudeCurve(ra, dec, lat, lon, start, end, 15);
    return { samples, start, end };
  }, [ra, dec, lat, lon, timeZone, atMs]);

  // Moon interference strip — same 15-min cadence as the altitude samples so
  // each band lines up with the curve directly below it. Undefined
  // moonIllumination (caller doesn't have tonight's phase) just means no bar.
  const moonBands = useMemo(() => {
    if (moonIllumination == null) return null;
    return computeMoonInterferenceCurve(ra, dec, lat, lon, start, end, moonIllumination, 15, moonBand);
  }, [ra, dec, lat, lon, start, end, moonIllumination, moonBand]);

  // Where the sun is still up, sampled on the strip's own cadence. The moon
  // being above the horizon at midday says nothing about tonight's imaging,
  // and drawing it made the row look busy on nights the moon never mattered:
  // a new moon drew a band across the afternoon. The threshold is the same
  // -18° (astronomical twilight) the rest of the app treats as dark — see
  // lib/nightWindow.ts. High-latitude summer has no such darkness, so the
  // whole row drops out, which is correct: there are no dark hours to spoil.
  const sunUpAt = useMemo(() => {
    const altitudes = (moonBands ?? []).map(b => SunCalc.getPosition(b.time, lat, lon).altitude);
    const limit = altitudes.some(a => a <= SUN_DARK_ALT_RAD) ? SUN_DARK_ALT_RAD : SUN_NAUTICAL_ALT_RAD;
    return altitudes.map(a => a > limit);
  }, [moonBands, lat, lon]);

  // Collapse consecutive same-state samples into one segment each, rather
  // than drawing 96 individual 15-minute rects — at the chart's actual pixel
  // width those read as a solid band with visible seams between every one
  // (a "barcode"), which for a nearly-uniform night looked like noise
  // instead of one continuous span.
  type MoonCategory = 'down' | 'daylight' | MoonVerdict;
  const moonSegments = useMemo(() => {
    if (!moonBands || moonBands.length === 0) return null;
    const segments: { startMs: number; endMs: number; category: MoonCategory }[] = [];
    for (let i = 0; i < moonBands.length; i++) {
      const band = moonBands[i];
      const category: MoonCategory = band.separation == null
        ? 'down'
        : sunUpAt[i]
          ? 'daylight'
          : band.verdict;
      const startMs = band.time.getTime();
      const endMs = moonBands[i + 1]?.time.getTime() ?? end.getTime();
      const last = segments[segments.length - 1];
      if (last && last.category === category) last.endMs = endMs;
      else segments.push({ startMs, endMs, category });
    }
    return segments;
  }, [moonBands, sunUpAt, end]);

  // Only runs where the moon is up AND the sky is dark get drawn. The row is
  // skipped entirely when there are none, rather than reserving height for an
  // empty strip.
  const moonVisibleSegments = useMemo(
    () => (moonSegments ?? []).filter(seg => seg.category !== 'down' && seg.category !== 'daylight'),
    [moonSegments],
  );

  // The strip's color for a verdict. The caption's swatch reads the same function, so the two cannot drift apart.
  const moonFill = (category: MoonCategory): string => (isNight
    ? (category === 'warning' ? '#a02828' : category === 'caution' ? '#661a1a' : 'rgba(102,26,26,0.38)')
    : category === 'warning'
      ? (isDark ? '#fb7185' : '#e11d48')
      : category === 'caution'
        ? (isDark ? '#fbbf24' : '#d97706')
        : (isDark ? 'rgba(251,191,36,0.38)' : 'rgba(217,119,6,0.3)'));

  // The worst the Moon gets tonight and the hours it stays that bad, for the caption.
  const moonSummary = useMemo(() => {
    if (moonVisibleSegments.length === 0) return null;
    const rank: Record<MoonCategory, number> = { down: 0, daylight: 0, ok: 1, caution: 2, warning: 3 };
    const worst = moonVisibleSegments.reduce((w, s) => (rank[s.category] > rank[w] ? s.category : w), moonVisibleSegments[0].category);
    const spans = moonVisibleSegments.filter(s => s.category === worst);
    return { worst, startMs: spans[0].startMs, endMs: spans[spans.length - 1].endMs };
  }, [moonVisibleSegments]);

  /** Degrees, over the same dark, Moon-up samples the strip draws. Null when there are none. */
  const moonClosestDeg = useMemo(() => {
    const seps = (moonBands ?? []).flatMap((b, i) => (b.separation == null || sunUpAt[i] ? [] : [b.separation]));
    return seps.length > 0 ? Math.min(...seps) : null;
  }, [moonBands, sunUpAt]);

  const { pathD, currentPoint } = useMemo(() => {
    const startMs = start.getTime();
    const spanMs = end.getTime() - startMs;

    // Normalize samples — allow negative y so below-horizon portions flow
    // smoothly through the Catmull-Rom spline without distorting the curve.
    // The SVG clips anything outside the viewBox.
    const points = samples.map(s => ({
      x: (s.time.getTime() - startMs) / spanMs,
      y: s.alt / 90,
      alt: s.alt,
      az: s.az,
    }));

    const path = buildSmoothPath(points);

    const nowMs = Date.now();
    const tNow = atMs != null ? -1 : (nowMs - startMs) / spanMs;
    let current: { x: number; y: number; alt: number; az: number } | null = null;
    if (tNow >= 0 && tNow <= 1 && points.length > 0) {
      // Linear interpolation between the two bracketing samples for a smooth dot
      const idxF = tNow * (points.length - 1);
      const i0 = Math.floor(idxF);
      const i1 = Math.min(points.length - 1, i0 + 1);
      const f = idxF - i0;
      const p0 = points[i0];
      const p1 = points[i1];
      let dAzNow = p1.az - p0.az;
      if (dAzNow > 180) dAzNow -= 360;
      if (dAzNow < -180) dAzNow += 360;
      current = {
        x: tNow,
        y: p0.y + (p1.y - p0.y) * f,
        alt: p0.alt + (p1.alt - p0.alt) * f,
        az: ((p0.az + dAzNow * f) % 360 + 360) % 360,
      };
    }

    return { pathD: path, currentPoint: current };
  }, [samples, start, end, atMs]);

  // Fixed chart geometry — not stretched across full width
  const W = viewWidth;
  // The Moon band sits in its own row between the horizon line and the hour
  // labels, so its ends read straight off the time axis. Above the plot it
  // floated free of the hours and looked like a stray mark.
  const moonBarH = 6;
  const moonBarGap = 5;
  // Whether the row exists at all — the moon is up during tonight's dark
  // hours. Otherwise the chart renders exactly as it did before this feature.
  const showMoonRow = moonVisibleSegments.length > 0;
  const naturalH = viewHeight + (showMoonRow ? moonBarH + moonBarGap : 0);
  // In fill mode the SVG's box is sized by the flex parent, so measure it and
  // hand the viewBox the height that matches that box exactly. Meeting the box
  // with a matching aspect ratio means the drawing scales uniformly (no
  // squashed text) and the leftover height becomes real plot, not letterbox.
  const svgRef = useRef<SVGSVGElement | null>(null);
  const clipId = useId();
  const [fillBox, setFillBox] = useState<{ w: number; h: number } | null>(null);
  useEffect(() => {
    const el = svgRef.current;
    if (!fill || !el) return;
    const ro = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (width <= 0 || height <= 0) return;
      setFillBox(prev =>
        prev && Math.abs(prev.w - width) < 1 && Math.abs(prev.h - height) < 1 ? prev : { w: width, h: height });
    });
    ro.observe(el);
    return () => ro.disconnect();
  }, [fill]);
  const H = fill && fillBox ? Math.max(naturalH, (fillBox.h / fillBox.w) * W) : naturalH;
  const padL = 10;
  const padR = 30;
  const padT = 10;
  const padB = 22 + (showMoonRow ? moonBarH + moonBarGap : 0);
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const xToPx = (x: number) => padL + x * plotW;
  const yToPx = (y: number) => padT + (1 - y) * plotH;
  const moonBarY = H - padB + moonBarGap;

  // The band's name, written beside it where there is room: before moonrise, else after moonset. A Moon that is up all
  // night leaves neither, and the name goes on the band's widest stretch.
  const moonName = t('altitudeChart.moonLabel');
  const moonNamePlace = (() => {
    if (!showMoonRow) return null;
    const px = (ms: number) => xToPx((ms - start.getTime()) / (end.getTime() - start.getTime()));
    const from = px(moonVisibleSegments[0].startMs);
    const to = px(moonVisibleSegments[moonVisibleSegments.length - 1].endMs);
    // The left end of a bare chart fades out, so a name there needs a little more room.
    const need = moonName.length * 6 + 6;
    if (from - padL >= need + (bare ? 14 : 0)) return { x: from - 5, anchor: 'end' as const, on: null };
    if (W - padR - to >= need) return { x: to + 5, anchor: 'start' as const, on: null };
    const widest = moonVisibleSegments.reduce((a, b) => (b.endMs - b.startMs > a.endMs - a.startMs ? b : a));
    return { x: (px(widest.startMs) + px(widest.endMs)) / 2, anchor: 'middle' as const, on: widest.category };
  })();

  // Bare: the accent token, so night (red) and space (violet) follow the theme.
  // `bare` is the chart drawn straight onto a banner. The banner is dark in the dark themes, so it draws in white; on the pale light-theme
  // banner it needs ink instead.
  const bareOnLight = bare && !isDark && !isNight;
  const bareInk = (alpha: number) => (bareOnLight ? `rgba(15,23,42,${alpha * 1.6})` : isNight ? `rgba(204,52,52,${alpha})` : `rgba(255,255,255,${alpha})`);
  const gridColor = bare ? bareInk(0.06) : isNight ? 'rgba(153,42,42,0.10)' : isDark ? 'rgba(148,163,184,0.10)' : 'rgba(100,116,139,0.14)';
  const axisLabelColor = isNight ? '#cc3434' : bare ? bareInk(bareOnLight ? 0.5 : 0.34) : isDark ? '#64748b' : '#94a3b8';
  const curveColor = bare ? 'var(--color-accent-400)' : isNight ? '#cc3333' : isDark ? '#e2e8f0' : '#475569';
  const dotFill = isNight ? '#cc3333' : isDark ? '#ffffff' : '#0f172a';
  const dotStroke = bare ? 'rgba(15,23,42,0.9)' : isNight ? '#000000' : isDark ? '#0f172a' : '#ffffff';
  const glowId = `${clipId}-glow`;
  const bandId = `${clipId}-band`;
  const skyClipId = `${clipId}-sky`;
  const bandRgb = isNight ? '204,51,51' : highlightTone === 'green' ? '52,211,153' : '251,191,36';

  // Hour labels on the even (or, for a long night, every third) hour of the
  // observer's clock. The window starts at sunset and ends at sunrise, so the
  // ticks sit inside it rather than at its ends; ones too close to the left
  // edge are dropped so their label is not clipped.
  const TICKS = useMemo(() => {
    const spanMs = end.getTime() - start.getTime();
    const every = spanMs > 13 * 3_600_000 ? 3 : 2;
    return hourTicks(start, end, timeZone)
      .map(d => ({ t: (d.getTime() - start.getTime()) / spanMs, hour: hourOfDay(d, timeZone), label: formatHourLabel(d, timeZone) }))
      .filter(tick => tick.hour % every === 0 && tick.t >= 0.03 && tick.t <= 0.97);
  }, [start, end, timeZone]);

  // Hover state — set by pointer move/click on the chart
  const [hover, setHover] = useState<{
    x: number;
    y: number;
    alt: number;
    az: number;
    time: Date;
  } | null>(null);

  /**
   * Compute a scrubbed point at normalized [0..1] t across the window,
   * linearly interpolating between the two bracketing 15-min samples.
   */
  const interpAt = useCallback(
    (t: number) => {
      const clamped = Math.max(0, Math.min(1, t));
      const idxF = clamped * (samples.length - 1);
      const i0 = Math.floor(idxF);
      const i1 = Math.min(samples.length - 1, i0 + 1);
      const f = idxF - i0;
      const s0 = samples[i0];
      const s1 = samples[i1];
      const alt = s0.alt + (s1.alt - s0.alt) * f;
      // Azimuth wraps 0↔360 — interpolate on the shorter arc
      let dAz = s1.az - s0.az;
      if (dAz > 180) dAz -= 360;
      if (dAz < -180) dAz += 360;
      const az = ((s0.az + dAz * f) % 360 + 360) % 360;
      const timeMs = s0.time.getTime() + (s1.time.getTime() - s0.time.getTime()) * f;
      return {
        x: clamped,
        y: alt / 90,
        alt,
        az,
        time: new Date(timeMs),
      };
    },
    [samples],
  );

  const handlePointer = useCallback(
    (e: ReactPointerEvent<SVGSVGElement>) => {
      const rect = e.currentTarget.getBoundingClientRect();
      // Map client X to viewBox X (SVG scales to container)
      const vbX = ((e.clientX - rect.left) / rect.width) * W;
      const clampedVbX = Math.max(padL, Math.min(W - padR, vbX));
      const t = (clampedVbX - padL) / plotW;
      const point = interpAt(t);
      setHover(point);
      onScrub?.({ time: point.time, alt: point.alt, az: point.az });
    },
    [interpAt, padL, plotW, W, onScrub],
  );

  const handleLeave = useCallback(() => {
    setHover(null);
    onScrub?.(null);
  }, [onScrub]);

  // The "active" point drives the header and the big marker.
  // Hover takes precedence over the real-time "now" position.
  const activePoint = hover ?? currentPoint;
  // With no cursor and "now" outside the chart (daytime), the header reports
  // tonight's best moment instead of a live reading of nothing.
  // The 15-minute samples draw the curve; the peak is not read off them. `peakAltitude` finds it to the minute, the same way
  // for every caller, so the header names the same minute as the object page's "Climbs to … around" sentence.
  const peakFromMs = (peakWithin?.start ?? start).getTime();
  const peakToMs = (peakWithin?.end ?? end).getTime();
  const peakPoint = useMemo(
    () => peakAltitude(ra, dec, lat, lon, new Date(peakFromMs), new Date(peakToMs)),
    [ra, dec, lat, lon, peakFromMs, peakToMs],
  );
  // On a past night the header reads the altitude at the moment that matters
  // (when you were imaging), with the peak beside it, not "tonight's" peak.
  const focusPoint = useMemo(() => {
    if (!focusAt || atMs == null || samples.length < 2) return null;
    const t = (focusAt.getTime() - start.getTime()) / (end.getTime() - start.getTime());
    return t >= 0 && t <= 1 ? interpAt(t) : null;
  }, [focusAt, atMs, samples.length, start, end, interpAt]);
  const headerPoint = activePoint ?? focusPoint ?? peakPoint;
  const headerAlt = headerPoint ? Math.round(headerPoint.alt) : 0;
  const headerDir = headerPoint ? azToCompass(headerPoint.az, t) : '';
  const headerLabel = hover
    ? formatHm(hover.time, timeZone)
    : currentPoint
      ? t('altitudeChart.currentAltitude')
      : focusPoint && peakPoint
        ? t('altitudeChart.atTimePeak', {
            time: formatHm(focusPoint.time, timeZone),
            peak: Math.round(peakPoint.alt),
            peakTime: formatHm(peakPoint.time, timeZone),
          })
        : peakPoint
          ? t(atMs != null ? 'altitudeChart.peakAtTime' : 'altitudeChart.peakAt', { time: formatHm(peakPoint.time, timeZone) })
          : '';

  if (samples.length === 0) return null;

  return (
    <div
      className={`max-w-xl ${
        fill ? 'flex min-h-fit flex-1 flex-col' : ''
      } ${
        bare ? '' : `rounded-xl border ${isDark ? 'bg-slate-900 border-slate-700' : 'bg-slate-50/80 border-slate-200'}`
      }`}
    >
      {/* Header — shows hovered point when scrubbing, otherwise live "now".
          The reading and its caption share one line: a second line of label
          cost vertical space the plot can use, and the number reads the same
          either way ("47°  04:42" while scrubbing). */}
      <div className={`flex items-baseline justify-between gap-2 ${bare ? 'pb-1' : 'px-4 pt-2.5 pb-1.5'}`}>
        <div className="flex min-w-0 items-baseline gap-2">
          <span className={`text-2xl font-bold leading-none tabular-nums ${bare || isDark ? 'text-white' : 'text-slate-900'}`}>
            {headerAlt}°
          </span>
          {headerLabel && (
            <span className={`truncate text-[0.6875rem] tabular-nums ${bare ? 'text-slate-500' : isDark ? 'text-slate-500' : 'text-slate-400'}`}>
              {headerLabel}
            </span>
          )}
        </div>
        {headerDir && (
          <div className={`shrink-0 text-sm font-semibold tracking-wide ${bare ? 'text-slate-400' : isDark ? 'text-slate-300' : 'text-slate-600'}`}>
            {headerDir}
          </div>
        )}
      </div>

      {/* Chart. In fill mode the SVG carries the natural strip height as its
          CSS aspect ratio: that is the floor it grows from, and it stops the
          measured box from feeding back into the intrinsic size the card
          contributes, which would inflate the chart on every measure. */}
      <svg
        ref={svgRef}
        viewBox={`0 0 ${W} ${H}`}
        preserveAspectRatio="xMidYMid meet"
        className={`w-full cursor-crosshair touch-none overflow-hidden ${fill ? 'shrink-0 grow' : ''}`}
        style={{
          display: 'block',
          ...(fill ? { aspectRatio: `${W} / ${naturalH}` } : {}),
          // The ends dissolve into the hero. The right edge fades late so the
          // degree labels stay readable.
          ...(bare ? (() => {
            const fade = 'linear-gradient(to right, transparent, #000 6%, #000 95%, transparent)';
            return { maskImage: fade, WebkitMaskImage: fade };
          })() : {}),
        }}
        onPointerMove={handlePointer}
        onPointerDown={handlePointer}
        onPointerLeave={handleLeave}
        onPointerCancel={handleLeave}
      >
        {/* Moon band — always moon-colored (pale gold when it's just up,
            saturating to amber then red as it gets close enough to matter),
            and only ever drawn across tonight's dark hours. Named
            in words beside it (see moonNamePlace). One rect per
            merged run, not per sample, so a long uniform stretch reads as one
            solid band. */}
        {showMoonRow && (
          <g role="img" aria-label={moonName}>
            <title>{moonName}</title>
            {moonVisibleSegments.map((seg, i) => {
              const spanMs = end.getTime() - start.getTime();
              const x0 = xToPx((seg.startMs - start.getTime()) / spanMs);
              const x1 = xToPx((seg.endMs - start.getTime()) / spanMs);
              const bandFill = moonFill(seg.category);
              return (
                <rect
                  key={i}
                  x={x0}
                  y={moonBarY}
                  width={Math.max(0, x1 - x0)}
                  height={moonBarH}
                  rx={seg === moonVisibleSegments[0] && moonVisibleSegments.length === 1 ? moonBarH / 2 : 0}
                  fill={bandFill}
                >
                  {/* Per-span tooltip: names the band and gives the hours it
                      covers, since only the color carries how bad it is. */}
                  <title>
                    {t('altitudeChart.moonStripSpan', {
                      start: formatHm(new Date(seg.startMs), timeZone),
                      end: formatHm(new Date(seg.endMs), timeZone),
                    })}
                  </title>
                </rect>
              );
            })}
            {moonNamePlace && (
              <text
                x={moonNamePlace.x}
                y={moonBarY + moonBarH / 2 + 3.5}
                fontSize={10}
                textAnchor={moonNamePlace.anchor}
                fill={moonNamePlace.on ? (isDark || isNight ? '#ffffff' : '#0f172a') : axisLabelColor}
                // On the band itself, an outline in the surface's own tone keeps the letters clear of its color.
                {...(moonNamePlace.on ? { stroke: isDark || isNight ? '#0f172a' : '#ffffff', strokeWidth: 3, paintOrder: 'stroke' } : {})}
                fontFamily="Inter, system-ui, sans-serif"
              >
                {moonName}
              </text>
            )}
          </g>
        )}

        {/* Horizontal grid at 0°, 30°, 60°, 90° */}
        {[0, 30, 60, 90].map(deg => {
          const y = yToPx(deg / 90);
          return (
            <g key={deg}>
              <line
                x1={padL}
                x2={W - padR}
                y1={y}
                y2={y}
                stroke={gridColor}
                strokeWidth={1}
                strokeDasharray={deg === 0 ? 'none' : '3 3'}
              />
              <text
                x={W - padR + 4}
                y={y + 3}
                fontSize={10}
                fill={axisLabelColor}
                fontFamily="Inter, system-ui, sans-serif"
              >
                {deg}°
              </text>
            </g>
          );
        })}

        {/* Minimum altitude threshold (user setting) */}
        {minAlt != null && minAlt > 0 && minAlt < 90 && (
          <line
            x1={padL}
            x2={W - padR}
            y1={yToPx(minAlt / 90)}
            y2={yToPx(minAlt / 90)}
            stroke={bare ? 'rgba(251,191,36,0.22)' : isNight ? 'rgba(204,51,51,0.45)' : isDark ? 'rgba(251,146,60,0.4)' : 'rgba(251,146,60,0.55)'}
            strokeWidth={1}
            strokeDasharray="4 4"
          />
        )}

        {/* A span of interest, e.g. when the session was imaged. Under the
            curve so the line stays crisp across it. */}
        {highlights?.map((span, i) => {
          const spanMs = end.getTime() - start.getTime();
          const x0 = Math.max(0, Math.min(1, (span.start.getTime() - start.getTime()) / spanMs));
          const x1 = Math.max(0, Math.min(1, (span.end.getTime() - start.getTime()) / spanMs));
          if (x1 <= x0) return null;
          const fill = bare
            ? `url(#${bandId})`
            : highlightTone === 'green'
              ? (isNight ? 'rgba(204,51,51,0.28)' : 'rgba(52,211,153,0.28)')
              : (isNight ? 'rgba(204,51,51,0.18)' : 'rgba(251,191,36,0.16)');
          return (
            <rect
              key={i}
              x={xToPx(x0)}
              y={padT}
              width={Math.max(1.5, xToPx(x1) - xToPx(x0))}
              height={plotH}
              fill={fill}
            />
          );
        })}

        {strongHighlights?.map((span, i) => {
          const spanMs = end.getTime() - start.getTime();
          const x0 = Math.max(0, Math.min(1, (span.start.getTime() - start.getTime()) / spanMs));
          const x1 = Math.max(0, Math.min(1, (span.end.getTime() - start.getTime()) / spanMs));
          if (x1 <= x0) return null;
          return (
            <rect
              key={`strong-${i}`}
              x={xToPx(x0)}
              y={padT}
              width={Math.max(1.5, xToPx(x1) - xToPx(x0))}
              height={plotH}
              fill={`rgb(${bandRgb})`}
              fillOpacity={0.42}
            />
          );
        })}

        {/* Fixed hour ticks */}
        {TICKS.map((tick, i) => (
          <text
            key={i}
            x={xToPx(tick.t)}
            y={H - 6}
            fontSize={10}
            fill={axisLabelColor}
            // Centered on its hour, except hard against the left edge, where it would be cut off.
            textAnchor={tick.t < 0.06 ? 'start' : 'middle'}
            fontFamily="Inter, system-ui, sans-serif"
          >
            {tick.label}
          </text>
        ))}

        {/* Altitude curve. Clipped at the plot's bottom edge so the stretch
            below the horizon does not run through the hour labels. */}
        <defs>
          <clipPath id={clipId}>
            <rect x={0} y={0} width={W} height={H - padB + 1} />
          </clipPath>
          {bare && (
            <>
              {/* Only the sky above the horizon glows, not the stretch the
                  spline carries below it. */}
              <clipPath id={skyClipId}>
                <rect x={0} y={padT} width={W} height={yToPx(0) - padT} />
              </clipPath>
              <linearGradient id={glowId} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0" stopColor="var(--color-accent-400)" stopOpacity="0.30" />
                <stop offset="1" stopColor="var(--color-accent-400)" stopOpacity="0" />
              </linearGradient>
              {/* The imaged stretch rises from the horizon and fades upward,
                  with no hard top edge. */}
              <linearGradient id={bandId} x1="0" y1="1" x2="0" y2="0">
                <stop offset="0" stopColor={`rgb(${bandRgb})`} stopOpacity={highlightTone === 'green' ? 0.24 : 0.12} />
                <stop offset="1" stopColor={`rgb(${bandRgb})`} stopOpacity="0" />
              </linearGradient>
            </>
          )}
        </defs>
        {bare && (
          <path
            clipPath={`url(#${skyClipId})`}
            d={`${transformPath(pathD, xToPx, yToPx)} L ${xToPx(1).toFixed(1)} ${yToPx(0).toFixed(1)} L ${xToPx(0).toFixed(1)} ${yToPx(0).toFixed(1)} Z`}
            fill={`url(#${glowId})`}
          />
        )}
        <path
          clipPath={`url(#${clipId})`}
          d={transformPath(pathD, xToPx, yToPx)}
          fill="none"
          style={bare ? { stroke: curveColor } : undefined}
          stroke={bare ? undefined : curveColor}
          strokeWidth={1.75}
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Real-time "now" marker — dim, stays put even while scrubbing */}
        {currentPoint && hover && (
          <circle
            cx={xToPx(currentPoint.x)}
            cy={yToPx(currentPoint.y)}
            r={3}
            fill={isNight ? 'rgba(153,42,42,0.4)' : isDark ? 'rgba(226,232,240,0.4)' : 'rgba(71,85,105,0.4)'}
          />
        )}

        {/* Active marker — follows the cursor while hovering, else sits at "now" */}
        {activePoint && (
          <g>
            <line
              x1={xToPx(activePoint.x)}
              x2={xToPx(activePoint.x)}
              y1={padT}
              y2={H - padB}
              stroke={bare ? bareInk(0.22) : isNight ? 'rgba(153,42,42,0.35)' : isDark ? 'rgba(226,232,240,0.35)' : 'rgba(71,85,105,0.35)'}
              strokeWidth={1}
            />
            <circle
              cx={xToPx(activePoint.x)}
              cy={yToPx(activePoint.y)}
              r={4.5}
              fill={dotFill}
              stroke={dotStroke}
              strokeWidth={1.5}
            />
          </g>
        )}
      </svg>

      {moonCaption && bare && moonIllumination != null && (
        <div className="flex shrink-0 items-start gap-2 pt-2 text-xs leading-snug text-slate-400">
          {moonSummary && <span aria-hidden className="mt-[5px] h-1.5 w-4 shrink-0 rounded-full" style={{ backgroundColor: moonFill(moonSummary.worst) }} />}
          <div className="min-w-0">
            <p>
              <span className="font-medium text-white">
                {t('altitudeChart.moonCaptionLabel', { illum: Math.round(moonIllumination) })}
              </span>
              {' · '}
              {moonSummary
                ? t(`altitudeChart.moonCaption.${moonSummary.worst}`, { band: t(`altitudeChart.band.${moonBand ?? 'broadband'}`) })
                : t('altitudeChart.moonNotUp')}
            </p>
            {moonSummary && moonClosestDeg != null && (
              <p className="tabular-nums">
                {t('altitudeChart.moonClosest', { deg: Math.round(moonClosestDeg) })}
                {moonSummary.worst !== 'ok' && ` · ${t('altitudeChart.moonCaptionHours', {
                  start: formatHm(new Date(moonSummary.startMs), timeZone),
                  end: formatHm(new Date(moonSummary.endMs), timeZone),
                })}`}
              </p>
            )}
          </div>
        </div>
      )}

      {moonCaption && moonSummary && moonIllumination != null && !bare && (
        <div className={`flex shrink-0 items-start gap-2 px-4 pb-3 pt-1 text-xs leading-snug ${isDark ? 'text-slate-400' : 'text-slate-600'}`}>
          <span aria-hidden className="mt-[5px] h-1.5 w-4 shrink-0 rounded-full" style={{ backgroundColor: moonFill(moonSummary.worst) }} />
          <div className="min-w-0">
            <p>
              <span className={`font-medium ${isDark ? 'text-slate-200' : 'text-slate-800'}`}>
                {t('altitudeChart.moonCaptionLabel', { illum: Math.round(moonIllumination) })}
              </span>
              {' · '}
              {t(`altitudeChart.moonCaption.${moonSummary.worst}`, { band: t(`altitudeChart.band.${moonBand ?? 'broadband'}`) })}
            </p>
            {moonSummary.worst !== 'ok' && (
              <p className="tabular-nums text-slate-500">
                {t('altitudeChart.moonCaptionHours', {
                  start: formatHm(new Date(moonSummary.startMs), timeZone),
                  end: formatHm(new Date(moonSummary.endMs), timeZone),
                })}
              </p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────

/**
 * Smooth cubic-Bezier path through normalized points using a Catmull-Rom-to-
 * Bezier conversion. Tension 0.5 gives a soft, slightly taut curve that
 * reads naturally for altitude-over-time without overshoot.
 */
function buildSmoothPath(points: { x: number; y: number }[]): string {
  if (points.length === 0) return '';
  if (points.length === 1) return `M ${points[0].x} ${points[0].y}`;

  const tension = 0.5;
  let d = `M ${points[0].x} ${points[0].y}`;
  for (let i = 0; i < points.length - 1; i++) {
    const p0 = points[i - 1] ?? points[i];
    const p1 = points[i];
    const p2 = points[i + 1];
    const p3 = points[i + 2] ?? p2;

    const c1x = p1.x + ((p2.x - p0.x) / 6) * tension;
    const c1y = p1.y + ((p2.y - p0.y) / 6) * tension;
    const c2x = p2.x - ((p3.x - p1.x) / 6) * tension;
    const c2y = p2.y - ((p3.y - p1.y) / 6) * tension;

    d += ` C ${c1x} ${c1y}, ${c2x} ${c2y}, ${p2.x} ${p2.y}`;
  }
  return d;
}

/** Remap an SVG path from normalized [0..1] coordinates into pixel space. */
function transformPath(
  d: string,
  xToPx: (x: number) => number,
  yToPx: (y: number) => number,
): string {
  let isX = true;
  return d.replace(/-?\d*\.?\d+/g, match => {
    const v = parseFloat(match);
    const out = isX ? xToPx(v) : yToPx(v);
    isX = !isX;
    return out.toFixed(1);
  });
}

function azToCompass(az: number, t: TFunc): string {
  const keys = ['n', 'ne', 'e', 'se', 's', 'sw', 'w', 'nw'];
  const idx = Math.round((az % 360) / 45) % 8;
  return t(`compass8.${keys[idx]}`, { ns: 'common' });
}
