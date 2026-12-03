/**
 * The sky map's canvas: the dome of the site's sky with stars, constellation figures, the user's objects, the
 * Sun and the Moon, the horizon profile and the camera frame, with pan and zoom by drag, pinch, wheel and keys.
 *
 * Smoothness on a phone comes from three choices:
 *  - Positions are projected by the parent once per time step (skyMapScene.ts), as typed arrays. A pan or a
 *    zoom only scales and shifts them here, with no trigonometry.
 *  - The view (zoom and pan) lives in a ref, not in React state, so a gesture never re-renders the page. A
 *    change asks for one animation frame, and frames are drawn only when something changed.
 *  - Stars are drawn in a few batches by brightness (one path and one fill per batch), not one fill each.
 *
 * The canvas has its pixel size set from devicePixelRatio (capped at 2, where a third pixel per point costs more
 * than it shows) so it is sharp on dense screens.
 */
import { useEffect, useLayoutEffect, useRef } from 'react';
import { drawMoonGlyph } from './moonGlyph';
import { skyBackground, skyPalette, type SkyPalette } from './skyPalette';
import { glareCircle, hitTest, panBy, zoomAbout, clampView, baseScale, SKY_VIEW_HOME, type SkyView } from '../../lib/skyMapView';
import { OBJECT_BLOCKED, OBJECT_HIDDEN, type SkyFrame, type SkyScene } from '../../lib/skyMapScene';
import { projectAltAz, type AltAz, type DomePoint } from '../../lib/skyProjection';
import { SKY_MAP_AZ_SLICES, SKY_MAP_BANDS, SKY_MAP_BAND_HEIGHT_DEG, SKY_MAP_CELLS } from '../../lib/visibilityCheck';

export interface SkyMoon extends AltAz {
  fraction: number;
  phase: number;
  /** Angular radius of the glare, from the planner's phase-scaled Moon threshold. */
  glareDeg: number;
}

export interface SkyCenterRequest {
  x: number;
  y: number;
  zoom: number;
  /** Changes for every request, so asking twice for the same spot still moves the view back to it. */
  key: number;
}

interface Props {
  scene: SkyScene;
  frame: SkyFrame;
  /** OBJECT_* per object, from objectStates(). */
  states: Uint8Array;
  selectedIndex: number;
  sun: AltAz;
  moon: SkyMoon;
  horizonProfile: readonly number[] | null;
  visibleSkyMap: readonly boolean[] | null;
  /** Camera frame tiles, each four dome points, or null for none. */
  fovTiles: DomePoint[][] | null;
  isNight: boolean;
  isDark: boolean;
  labels: { cardinals: [string, string, string, string]; ariaLabel: string };
  centerRequest: SkyCenterRequest | null;
  onSelect: (index: number) => void;
}

/** A press that travels less than this is a tap, not a drag. */
const TAP_SLOP_PX = 6;
/** How far from an object a tap still picks it: a fingertip, not a pixel. */
const HIT_RADIUS_PX = 22;
/** Star batches by magnitude: each is one path, so a frame makes six fills for three thousand stars. */
const STAR_BINS = [1, 2, 3, 4, 5, 9];

export function SkyDomeCanvas(props: Props) {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const wrapRef = useRef<HTMLDivElement | null>(null);
  // The latest props, for the draw loop, which lives outside React's render.
  const propsRef = useRef(props);
  // What the loop set up below hands back: ask for a frame, or move the view.
  const apiRef = useRef<{ request: () => void; center: (req: SkyCenterRequest) => void } | null>(null);

  // Any new data or setting redraws once.
  useLayoutEffect(() => {
    propsRef.current = props;
    apiRef.current?.request();
  });

  useEffect(() => {
    const req = props.centerRequest;
    if (req) apiRef.current?.center(req);
  }, [props.centerRequest]);

  // The draw loop, sizing and gestures, set up once. The view (zoom and pan) is a local here, never React state.
  useEffect(() => {
    const canvas = canvasRef.current;
    const wrap = wrapRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !wrap || !ctx) return;
    let view: SkyView = SKY_VIEW_HOME;
    let size = { w: 0, h: 0, dpr: 1 };
    let raf: number | null = null;
    // Screen x, y of every object as last drawn, and which were drawn, for tap hit-testing.
    const screen = { xy: new Float32Array(0), drawn: new Uint8Array(0) };
    const thumbs = new Map<string, HTMLImageElement | 'failed'>();

    const draw = () => {
      raf = null;
      if (size.w === 0 || size.h === 0) return;
      renderSky(ctx, size.w, size.h, size.dpr, view, propsRef.current, screen, thumbs, request);
    };
    // One frame for any number of changes before the next paint: a gesture's twenty events draw once.
    const request = () => {
      if (raf == null) raf = requestAnimationFrame(draw);
    };
    apiRef.current = {
      request,
      center: req => {
        view = clampView({ zoom: req.zoom, cx: req.x, cy: req.y });
        request();
      },
    };

    // Size the backing store to the box and the screen's pixel density.
    const resize = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      size = { w, h, dpr };
      canvas.width = Math.round(w * dpr);
      canvas.height = Math.round(h * dpr);
      if (raf != null) cancelAnimationFrame(raf);
      draw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    // Gestures. Pointer events cover mouse, pen and touch alike; two pointers down is a pinch.
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt: { x: number; y: number } | null = null;
    let moved = false;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const pinch = () => {
      const [a, b] = [...pointers.values()];
      return { mid: { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, dist: Math.hypot(a.x - b.x, a.y - b.y) };
    };

    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      const p = local(e);
      pointers.set(e.pointerId, p);
      if (pointers.size === 1) { downAt = p; moved = false; } else moved = true;
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) return;
      const p = local(e);
      const { w, h } = size;
      if (pointers.size >= 2) {
        const before = pinch();
        pointers.set(e.pointerId, p);
        const after = pinch();
        if (before.dist > 0) view = zoomAbout(view, w, h, after.mid, after.dist / before.dist);
        view = panBy(view, w, h, after.mid.x - before.mid.x, after.mid.y - before.mid.y);
        request();
        return;
      }
      pointers.set(e.pointerId, p);
      if (downAt && !moved && Math.hypot(p.x - downAt.x, p.y - downAt.y) < TAP_SLOP_PX) return;
      moved = true;
      view = panBy(view, w, h, p.x - prev.x, p.y - prev.y);
      request();
    };
    const onUp = (e: PointerEvent) => {
      const wasSingle = pointers.size === 1;
      pointers.delete(e.pointerId);
      if (e.type === 'pointerup' && wasSingle && !moved) {
        propsRef.current.onSelect(hitTest(screen.xy, screen.drawn, local(e), HIT_RADIUS_PX));
      }
      if (pointers.size === 0) downAt = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      // A notch of a mouse wheel is about 100; a trackpad sends many small deltas. Exponential either way.
      view = zoomAbout(view, size.w, size.h, local(e), Math.exp(-e.deltaY * 0.0015));
      request();
    };
    const onKey = (e: KeyboardEvent) => {
      const { w, h } = size;
      const step = 40;
      const center = { x: w / 2, y: h / 2 };
      const next =
        e.key === 'ArrowLeft' ? panBy(view, w, h, step, 0)
          : e.key === 'ArrowRight' ? panBy(view, w, h, -step, 0)
            : e.key === 'ArrowUp' ? panBy(view, w, h, 0, step)
              : e.key === 'ArrowDown' ? panBy(view, w, h, 0, -step)
                : e.key === '+' || e.key === '=' ? zoomAbout(view, w, h, center, 1.25)
                  : e.key === '-' || e.key === '_' ? zoomAbout(view, w, h, center, 0.8)
                    : e.key === '0' ? SKY_VIEW_HOME
                      : null;
      if (!next) return;
      e.preventDefault();
      view = next;
      request();
    };

    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    // Not passive: the wheel zooms the map and must not also scroll the page.
    canvas.addEventListener('wheel', onWheel, { passive: false });
    canvas.addEventListener('keydown', onKey);
    return () => {
      ro.disconnect();
      if (raf != null) cancelAnimationFrame(raf);
      apiRef.current = null;
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
      canvas.removeEventListener('keydown', onKey);
    };
  }, []);

  return (
    <div ref={wrapRef} className="absolute inset-0">
      <canvas
        ref={canvasRef}
        role="img"
        aria-label={props.labels.ariaLabel}
        tabIndex={0}
        data-sky-canvas
        className="block h-full w-full cursor-grab touch-none select-none outline-none active:cursor-grabbing focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500/60"
      />
    </div>
  );
}

// ─── Drawing ─────────────────────────────────────────────────────────────────

function renderSky(
  ctx: CanvasRenderingContext2D,
  w: number,
  h: number,
  dpr: number,
  view: SkyView,
  p: Props,
  screen: { xy: Float32Array; drawn: Uint8Array },
  thumbs: Map<string, HTMLImageElement | 'failed'>,
  requestDraw: () => void,
) {
  const pal = skyPalette(p.isNight, p.isDark);
  const s = baseScale(w, h) * view.zoom;
  const ox = w / 2 - view.cx * s;
  const oy = h / 2 - view.cy * s;
  const X = (x: number) => ox + x * s;
  const Y = (y: number) => oy + y * s;
  // A point well outside the canvas is not drawn at all; the margin keeps a label half on screen.
  const onScreen = (x: number, y: number, m = 40) => x > -m && x < w + m && y > -m && y < h + m;

  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  ctx.fillStyle = pal.outside;
  ctx.fillRect(0, 0, w, h);

  // The sky inside the horizon, lit by the Sun when it is near or above it.
  ctx.beginPath();
  ctx.arc(ox, oy, s, 0, Math.PI * 2);
  ctx.fillStyle = skyBackground(pal, p.sun.alt);
  ctx.fill();

  ctx.save();
  ctx.beginPath();
  ctx.arc(ox, oy, s, 0, Math.PI * 2);
  ctx.clip();

  // Altitude rings at 30 and 60 degrees.
  ctx.strokeStyle = pal.grid;
  ctx.lineWidth = 1;
  ctx.setLineDash([3, 5]);
  for (const alt of [30, 60]) {
    ctx.beginPath();
    ctx.arc(ox, oy, Math.tan(((90 - alt) * Math.PI) / 360) * s, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.setLineDash([]);

  // Constellation figures, one path. A segment is kept while either end is near the horizon; the clip trims it.
  const L = p.frame.lines;
  const seg = p.scene.lineSegments;
  ctx.strokeStyle = pal.line;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (let i = 0; i < seg.length; i += 2) {
    const a = seg[i] * 3, b = seg[i + 1] * 3;
    if (L[a + 2] < -0.15 && L[b + 2] < -0.15) continue;
    const ax = X(L[a]), ay = Y(L[a + 1]), bx = X(L[b]), by = Y(L[b + 1]);
    if (!onScreen(ax, ay, 400) && !onScreen(bx, by, 400)) continue;
    ctx.moveTo(ax, ay);
    ctx.lineTo(bx, by);
  }
  ctx.stroke();

  // Stars, a path per brightness band. They swell a little when zoomed in, so a close view is not empty dots, and
  // shrink on a small map, where three thousand full-size dots on a phone-wide dome ran together.
  const st = p.frame.stars;
  const mags = p.scene.starMags;
  const small = Math.max(0.6, Math.min(1, s / view.zoom / 380));
  const grow = Math.pow(view.zoom, 0.3) * small;
  let lo = -Infinity;
  for (const hi of STAR_BINS) {
    const mid = Math.min(hi - 0.5, 5);
    const r = Math.max(0.6, (2.9 - 0.42 * mid) * grow);
    const alpha = Math.max(0.35, Math.min(1, 1.15 - mid * 0.13));
    ctx.fillStyle = `rgba(${pal.star[0]},${pal.star[1]},${pal.star[2]},${alpha})`;
    ctx.beginPath();
    for (let i = 0; i < mags.length; i++) {
      const m = mags[i];
      if (m <= lo || m > hi) continue;
      if (st[i * 3 + 2] < -0.02) continue;
      const x = X(st[i * 3]), y = Y(st[i * 3 + 1]);
      if (!onScreen(x, y, 4)) continue;
      ctx.moveTo(x + r, y);
      ctx.arc(x, y, r, 0, Math.PI * 2);
    }
    ctx.fill();
    lo = hi;
  }

  // Constellation names: the prominent ones on the whole dome, all of them once zoomed in.
  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.fillStyle = pal.constellationName;
  // On a phone-sized dome only the best-known names fit at first.
  const maxRank = view.zoom < 1.8 ? (small < 0.8 ? 1 : 2) : 3;
  p.scene.labels.forEach((label, i) => {
    if (label.rank > maxRank || p.frame.labels[i * 3 + 2] < 0.08) return;
    const x = X(p.frame.labels[i * 3]), y = Y(p.frame.labels[i * 3 + 1]);
    if (onScreen(x, y)) ctx.fillText(label.name.toUpperCase(), x, y);
  });

  drawObstructions(ctx, p, pal, X, Y, s, ox, oy);

  // The Moon's glare: where its light washes out a broadband target, the planner's threshold for its phase.
  if (p.moon.alt > -2) {
    const g = glareCircle(p.moon.alt, p.moon.az, p.moon.glareDeg);
    const gx = X(g.x), gy = Y(g.y), gr = g.r * s;
    const [r, gg, b] = pal.glare;
    const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr);
    grad.addColorStop(0, `rgba(${r},${gg},${b},${0.10 + 0.12 * p.moon.fraction})`);
    grad.addColorStop(1, `rgba(${r},${gg},${b},0)`);
    ctx.fillStyle = grad;
    ctx.beginPath();
    ctx.arc(gx, gy, gr, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = `rgba(${r},${gg},${b},0.35)`;
    ctx.setLineDash([2, 4]);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  drawObjects(ctx, p, pal, X, Y, view.zoom, onScreen, screen, thumbs, requestDraw);

  // The camera frame (and mosaic tiles) on the selected target.
  if (p.fovTiles) {
    ctx.strokeStyle = pal.fov;
    ctx.lineWidth = 1.4;
    for (const tile of p.fovTiles) {
      ctx.beginPath();
      tile.forEach((c, i) => (i === 0 ? ctx.moveTo(X(c.x), Y(c.y)) : ctx.lineTo(X(c.x), Y(c.y))));
      ctx.closePath();
      ctx.stroke();
    }
  }

  // The Sun, while it is up or just under the horizon (twilight's start and end of the scrubber).
  if (p.sun.alt > -1) {
    const sp = projectAltAz(p.sun.alt, p.sun.az);
    ctx.beginPath();
    ctx.arc(X(sp.x), Y(sp.y), 9, 0, Math.PI * 2);
    ctx.fillStyle = pal.sun;
    ctx.fill();
  }
  if (p.moon.alt > -1) {
    const mp = projectAltAz(p.moon.alt, p.moon.az);
    drawMoonGlyph(ctx, X(mp.x), Y(mp.y), 9, p.moon.fraction, p.moon.phase, p.isDark, p.isNight, true);
  }

  ctx.restore();

  // The horizon, and the compass outside it.
  ctx.beginPath();
  ctx.arc(ox, oy, s, 0, Math.PI * 2);
  ctx.strokeStyle = pal.ring;
  ctx.lineWidth = 1.5;
  ctx.stroke();
  ctx.fillStyle = pal.cardinal;
  ctx.font = 'bold 13px system-ui, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  p.labels.cardinals.forEach((label, i) => {
    const c = projectAltAz(0, i * 90);
    const x = ox + c.x * (s + 14), y = oy + c.y * (s + 14);
    if (onScreen(x, y, 0)) ctx.fillText(label, x, y);
  });
  ctx.textBaseline = 'alphabetic';
  ctx.textAlign = 'left';
}

/** The ground the site's horizon profile raises, and the cells its visible-sky map marks blocked. */
function drawObstructions(
  ctx: CanvasRenderingContext2D,
  p: Props,
  pal: SkyPalette,
  X: (x: number) => number,
  Y: (y: number) => number,
  s: number,
  ox: number,
  oy: number,
) {
  const point = (alt: number, az: number) => {
    const d = projectAltAz(alt, az);
    return [X(d.x), Y(d.y)] as const;
  };
  const profile = p.horizonProfile;
  if (profile && profile.length === 36 && profile.some(v => v > 0)) {
    // The ring between the horizon and the profile, filled even-odd: the dome circle, then the profile's outline.
    ctx.beginPath();
    ctx.arc(ox, oy, s, 0, Math.PI * 2);
    for (let i = 0; i < 36; i++) {
      // Each bucket is flat across its ten degrees, the same steps the planner reads it in.
      for (let k = 0; k <= 4; k++) {
        const [x, y] = point(profile[i], i * 10 + k * 2.5);
        if (i === 0 && k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
    ctx.fillStyle = pal.ground;
    ctx.fill('evenodd');
    ctx.strokeStyle = pal.horizonLine;
    ctx.lineWidth = 1;
    ctx.beginPath();
    for (let i = 0; i < 36; i++) {
      for (let k = 0; k <= 4; k++) {
        const [x, y] = point(profile[i], i * 10 + k * 2.5);
        if (i === 0 && k === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
    }
    ctx.closePath();
    ctx.stroke();
  }

  const mask = p.visibleSkyMap;
  if (mask && mask.length === SKY_MAP_CELLS && mask.some(v => !v)) {
    ctx.fillStyle = pal.ground;
    ctx.beginPath();
    for (let slice = 0; slice < SKY_MAP_AZ_SLICES; slice++) {
      for (let band = 0; band < SKY_MAP_BANDS; band++) {
        if (mask[slice * SKY_MAP_BANDS + band]) continue;
        const az0 = slice * 10, az1 = az0 + 10;
        const alt0 = band * SKY_MAP_BAND_HEIGHT_DEG, alt1 = alt0 + SKY_MAP_BAND_HEIGHT_DEG;
        // Each cell's edges are arcs on the dome; five points a side follow them closely enough.
        for (let k = 0; k <= 4; k++) {
          const [x, y] = point(alt0, az0 + (k * (az1 - az0)) / 4);
          if (k === 0) ctx.moveTo(x, y);
          else ctx.lineTo(x, y);
        }
        for (let k = 4; k >= 0; k--) {
          const [x, y] = point(alt1, az0 + (k * (az1 - az0)) / 4);
          ctx.lineTo(x, y);
        }
        ctx.closePath();
      }
    }
    ctx.fill();
  }
}

function drawObjects(
  ctx: CanvasRenderingContext2D,
  p: Props,
  pal: SkyPalette,
  X: (x: number) => number,
  Y: (y: number) => number,
  zoom: number,
  onScreen: (x: number, y: number, m?: number) => boolean,
  screen: { xy: Float32Array; drawn: Uint8Array },
  thumbs: Map<string, HTMLImageElement | 'failed'>,
  requestDraw: () => void,
) {
  const objs = p.scene.objects;
  const f = p.frame.objects;
  if (screen.xy.length !== objs.length * 2) {
    screen.xy = new Float32Array(objs.length * 2);
    screen.drawn = new Uint8Array(objs.length);
  }
  screen.drawn.fill(0);

  let mine = 0;
  for (let i = 0; i < objs.length; i++) {
    if (p.states[i] !== OBJECT_HIDDEN && objs[i].status !== 'catalog') mine++;
  }
  // Names of the user's own objects show once there is room for them; catalog names only when close in.
  const nameMine = zoom >= 1.6 || mine <= 30;
  const nameCatalog = zoom >= 4;
  const badge = Math.min(16, 6 + 2.5 * zoom);

  ctx.font = '10px system-ui, sans-serif';
  ctx.textAlign = 'center';
  // Catalog objects first and lightest, so the user's own sit on top.
  for (const pass of ['catalog', 'wishlist', 'imaged'] as const) {
    for (let i = 0; i < objs.length; i++) {
      const o = objs[i];
      const state = p.states[i];
      if (o.status !== pass || state === OBJECT_HIDDEN) continue;
      const x = X(f[i * 3]), y = Y(f[i * 3 + 1]);
      screen.xy[i * 2] = x;
      screen.xy[i * 2 + 1] = y;
      if (!onScreen(x, y)) continue;
      screen.drawn[i] = 1;
      ctx.globalAlpha = state === OBJECT_BLOCKED ? 0.35 : 1;
      if (pass === 'catalog') {
        ctx.strokeStyle = pal.catalog;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(x, y, Math.min(5, 2 + zoom * 0.4), 0, Math.PI * 2);
        ctx.stroke();
      } else if (pass === 'wishlist') {
        // A diamond: a target still to shoot.
        const r = Math.min(8, 4 + zoom * 0.6);
        ctx.fillStyle = pal.wishlist;
        ctx.beginPath();
        ctx.moveTo(x, y - r);
        ctx.lineTo(x + r, y);
        ctx.lineTo(x, y + r);
        ctx.lineTo(x - r, y);
        ctx.closePath();
        ctx.fill();
      } else {
        drawImagedBadge(ctx, o.thumbnailUrl, x, y, badge, pal, p.isNight, thumbs, requestDraw);
      }
      const named = pass === 'catalog' ? nameCatalog && (o.magnitude ?? 99) < 10 : nameMine;
      if (named || i === p.selectedIndex) {
        ctx.fillStyle = pal.label;
        ctx.fillText(o.id, x, y + (pass === 'imaged' ? badge : 6) + 11);
      }
    }
  }
  ctx.globalAlpha = 1;

  const sel = p.selectedIndex;
  if (sel >= 0 && sel < objs.length && p.states[sel] !== OBJECT_HIDDEN) {
    const x = screen.xy[sel * 2], y = screen.xy[sel * 2 + 1];
    ctx.strokeStyle = pal.selected;
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.arc(x, y, (objs[sel].status === 'imaged' ? badge : 8) + 5, 0, Math.PI * 2);
    ctx.stroke();
  }
}

/** A captured object: its own picture in a ring, or a filled disc until (or unless) the picture loads. */
function drawImagedBadge(
  ctx: CanvasRenderingContext2D,
  url: string | null,
  x: number,
  y: number,
  r: number,
  pal: SkyPalette,
  isNight: boolean,
  thumbs: Map<string, HTMLImageElement | 'failed'>,
  requestDraw: () => void,
) {
  // Night mode draws no photograph: its colors are exactly the light red mode keeps off the screen.
  let img: HTMLImageElement | 'failed' | undefined;
  if (url && !isNight) {
    img = thumbs.get(url);
    if (!img) {
      const el = new Image();
      el.decoding = 'async';
      el.onload = requestDraw;
      el.onerror = () => { thumbs.set(url, 'failed'); requestDraw(); };
      el.src = url;
      thumbs.set(url, el);
      img = el;
    }
  }
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  if (img && img !== 'failed' && img.complete && img.naturalWidth > 0) {
    ctx.save();
    ctx.clip();
    // Cover the disc with the picture's middle, whatever its shape.
    const k = (2 * r) / Math.min(img.naturalWidth, img.naturalHeight);
    const dw = img.naturalWidth * k, dh = img.naturalHeight * k;
    ctx.drawImage(img, x - dw / 2, y - dh / 2, dw, dh);
    ctx.restore();
  } else {
    ctx.fillStyle = pal.imaged;
    ctx.globalAlpha *= 0.85;
    ctx.fill();
    ctx.globalAlpha /= 0.85;
  }
  ctx.strokeStyle = pal.imaged;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(x, y, r, 0, Math.PI * 2);
  ctx.stroke();
}
