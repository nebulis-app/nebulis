/**
 * The Universe view's canvas: the Milky Way from above at true scale, the Sun, the galactic center, rings of distance
 * around the Sun, and every object whose distance is known, where it really is. Drag to pan, scroll or pinch to zoom,
 * from a few dozen light-years across to billions; click an object to select it.
 *
 * Like SkyDomeCanvas, the view (center and scale) lives here, outside React's render, and is drawn on animation
 * frames; the page hears about it through onView (once per frame at most) to place the edge chips and the minimap.
 */
import { useEffect, useRef } from 'react';
import type { SkyDomeStatus } from '../../lib/api/catalog';
import {
  ARMS, SUN_POINT, SUN_TO_CENTER_LY, armPoint, homeView, ringSteps, toScreen, type FlyRequest, type MapPoint, type ViewBox,
} from '../../lib/galaxy';
import { universePalette } from './universePalette';
import type { ViewInsets } from '../../lib/skyMapView';
import { GALAXY_HALF_LY, galaxyPicture, galaxyPictureIfReady, galaxyPictureSize } from './galaxyPainter';

export interface UniverseObject {
  id: string;
  name: string;
  status: SkyDomeStatus;
  at: MapPoint;
  distanceLy: number;
  /** The object's true size across, ly, when its angular size is known. */
  sizeLy: number | null;
}

interface Props {
  /** Room the panels over the map take, CSS px. A place the view goes to is centered in what is left. */
  insets?: ViewInsets;
  objects: UniverseObject[];
  selectedId: string | null;
  isNight: boolean;
  labels: {
    galacticCenter: string;
    milkyWay: string;
    sun: string;
    youAreHere: string;
    arms: Record<string, string>;
    ariaLabel: string;
    distance: (ly: number) => string;
  };
  flyRequest: FlyRequest | null;
  onSelect: (id: string | null) => void;
  onView: (view: ViewBox) => void;
}

const MIN_WIDTH_LY = 30;
const MAX_WIDTH_LY = 6e9;

export function UniverseCanvas(props: Props) {
  const wrapRef = useRef<HTMLDivElement>(null);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const propsRef = useRef(props);
  const apiRef = useRef<{ request: () => void; fly: (r: FlyRequest) => void } | null>(null);

  useEffect(() => {
    propsRef.current = props;
    apiRef.current?.request();
  });

  useEffect(() => {
    if (props.flyRequest) apiRef.current?.fly(props.flyRequest);
  }, [props.flyRequest]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let size = { w: 1, h: 1, dpr: 1 };
    let view = { cx: 0, cy: -SUN_TO_CENTER_LY / 2, scale: 1 };
    let sized = false;
    let raf: number | null = null;
    let anim: { from: typeof view; to: typeof view; t0: number } | null = null;
    // The user's own object under the pointer, when no button is down: its line to the Sun is drawn.
    let hoverId: string | null = null;

    const clampScale = (scale: number) => Math.max(size.w / MAX_WIDTH_LY, Math.min(size.w / MIN_WIDTH_LY, scale));
    const box = (): ViewBox => ({ cx: view.cx, cy: view.cy, scale: view.scale, w: size.w, h: size.h });

    let upgrade: number | null = null;
    const request = () => {
      if (raf == null) raf = requestAnimationFrame(() => { raf = null; draw(); });
    };

    const draw = () => {
      const p = propsRef.current;
      const pal = universePalette(p.isNight);
      // Cached per theme and size, so this is a lookup on every frame after the first. A large screen wants the
      // 4096 px picture, which takes about a second to paint: the 2048 one shows first and the large one follows.
      const want = galaxyPictureSize(size.w * size.dpr);
      let picture = galaxyPictureIfReady(p.isNight, want);
      if (!picture) {
        picture = galaxyPicture(p.isNight, 2048);
        if (want > 2048 && upgrade == null) {
          upgrade = window.setTimeout(() => {
            upgrade = null;
            galaxyPicture(propsRef.current.isNight, want);
            request();
          }, 120);
        }
      }
      const bitmap = { canvas: picture };
      if (anim) {
        const t = Math.min(1, (performance.now() - anim.t0) / 700);
        const e = t < 0.5 ? 2 * t * t : 1 - (-2 * t + 2) ** 2 / 2;
        const ls = Math.log(anim.from.scale) + (Math.log(anim.to.scale) - Math.log(anim.from.scale)) * e;
        view = { cx: anim.from.cx + (anim.to.cx - anim.from.cx) * e, cy: anim.from.cy + (anim.to.cy - anim.from.cy) * e, scale: Math.exp(ls) };
        if (t >= 1) anim = null;
        else request();
      }
      const v = box();
      const widthLy = size.w / view.scale;
      ctx.setTransform(size.dpr, 0, 0, size.dpr, 0, 0);
      ctx.fillStyle = pal.background;
      ctx.fillRect(0, 0, size.w, size.h);

      // The Milky Way, faded when the view is so close the picture's grain would show, or so far it is a dot.
      // The picture holds about 60 ly a pixel: closer than ~40 kly across its grain shows, so it fades as the view narrows.
      const galaxyAlpha = widthLy < 1_500 ? 0.2 : widthLy < 8_000 ? 0.45 : widthLy < 25_000 ? 0.75 : 1;
      const tl = toScreen(v, { x: -GALAXY_HALF_LY, y: GALAXY_HALF_LY });
      const span = 2 * GALAXY_HALF_LY * view.scale;
      ctx.globalAlpha = galaxyAlpha;
      ctx.imageSmoothingEnabled = true;
      ctx.drawImage(bitmap.canvas, tl.x, tl.y, span, span);
      ctx.globalAlpha = 1;

      const font = (px: number, weight = 500) => `${weight} ${px}px ui-sans-serif, system-ui, sans-serif`;
      // Every label gets a dark halo, so it reads over the bright bulge and the arms.
      ctx.shadowColor = p.isNight ? 'rgba(0,0,0,1)' : 'rgba(4,6,14,0.95)';
      ctx.shadowBlur = 0;
      const halo = (on: boolean) => { ctx.shadowBlur = on ? 5 : 0; };
      // A solid dark outline under the text: a soft halo alone left gray text unreadable over the bright arms. Not in
      // Night, whose dim reds turn to dark smudges with one; the halo is enough on the dark red picture.
      const paint = (text: string, x: number, y: number) => {
        if (!p.isNight) {
          ctx.save();
          ctx.shadowBlur = 0;
          ctx.lineJoin = 'round';
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = 'rgba(4,6,14,0.7)';
          ctx.strokeText(text, x, y);
          ctx.restore();
        }
        ctx.fillText(text, x, y);
      };
      const mono = (px: number) => `${px}px ui-monospace, SFMono-Regular, Menlo, monospace`;
      const sun = toScreen(v, SUN_POINT);
      const center = toScreen(v, { x: 0, y: 0 });

      // The Sun's orbit, dashed, when the Galaxy is in view.
      if (widthLy > 10_000 && widthLy < 2e6) {
        ctx.strokeStyle = pal.orbit;
        ctx.setLineDash([4, 6]);
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.arc(center.x, center.y, SUN_TO_CENTER_LY * view.scale, 0, Math.PI * 2);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // Rings of distance around the Sun, labeled along the line to the center.
      ctx.lineWidth = 1;
      const toCenter = Math.atan2(center.y - sun.y, center.x - sun.x);
      for (const r of ringSteps(widthLy)) {
        const rp = r * view.scale;
        ctx.strokeStyle = pal.ring;
        ctx.beginPath();
        ctx.arc(sun.x, sun.y, rp, 0, Math.PI * 2);
        ctx.stroke();
        const lx = sun.x + Math.cos(toCenter - 0.18) * rp;
        const ly = sun.y + Math.sin(toCenter - 0.18) * rp;
        ctx.fillStyle = pal.ringLabel;
        ctx.font = mono(11);
        ctx.textAlign = 'center';
        halo(true);
        paint(p.labels.distance(r), lx, ly);
        halo(false);
      }

      // Arm names, spaced capitals, while the arms read as arms.

      // Seen from millions of light-years, the Galaxy is a small spiral with its name.
      if (widthLy > 1.5e6) {
        ctx.globalAlpha = 0.9;
        ctx.drawImage(bitmap.canvas, center.x - 14, center.y - 14, 28, 28);
        ctx.globalAlpha = 1;
        halo(true);
        ctx.font = font(11, 600);
        ctx.fillStyle = pal.labelMuted;
        ctx.textAlign = 'left';
        paint(p.labels.milkyWay, center.x + 18, center.y - 12);
        halo(false);
      }

      // The galactic center.
      if (widthLy < 1.5e6) {
        // Four short ticks with the middle left open, so the core shows through rather than a ring over it.
        ctx.strokeStyle = pal.center;
        ctx.lineWidth = 1;
        ctx.globalAlpha = 0.75;
        ctx.beginPath();
        for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
          ctx.moveTo(center.x + dx * 4, center.y + dy * 4);
          ctx.lineTo(center.x + dx * 9, center.y + dy * 9);
        }
        ctx.stroke();
        ctx.globalAlpha = 1;
        ctx.textAlign = 'left';
        halo(true);
        ctx.font = font(12, 700);
        ctx.fillStyle = pal.label;
        const name = p.labels.galacticCenter.toUpperCase();
        paint(name, center.x + 16, center.y + 4);
        ctx.font = mono(11);
        ctx.fillStyle = pal.labelMuted;
        ctx.font = font(12, 700);
        const nameW = ctx.measureText(name).width;
        ctx.font = mono(11);
        paint(`· ${p.labels.distance(SUN_TO_CENTER_LY)}`, center.x + 22 + nameW, center.y + 4);
        halo(false);
      }

      // A line from the Sun to the selected object and to the one under the pointer. One to every imaged object made
      // a starburst around the Sun, the busiest part of the map.
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 1;
      for (const o of p.objects) {
        if (o.id !== p.selectedId && o.id !== hoverId) continue;
        // Inside the Galaxy only: a line to a galaxy millions of light-years off would cross the whole map.
        if (o.distanceLy > 200_000 || o.distanceLy * view.scale < 8) continue;
        const s = toScreen(v, o.at);
        ctx.beginPath();
        ctx.moveTo(sun.x, sun.y);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }

      // The objects: catalog dots first, then the wishlist and the imaged on top.
      const order: SkyDomeStatus[] = ['catalog', 'wishlist', 'imaged'];
      // The Sun's and the galactic center's labels are drawn later but always: their room is taken first, so an
      // object's or an arm's name moves or gives way instead of landing on them.
      const placedLabels: Rect[] = [];
      ctx.font = font(12, 700);
      placedLabels.push({ x: sun.x + 8, y: sun.y - 10, w: ctx.measureText(p.labels.sun.toUpperCase()).width + 130, h: 18 });
      if (widthLy < 1.5e6) {
        placedLabels.push({ x: center.x - 14, y: center.y - 14, w: ctx.measureText(p.labels.galacticCenter.toUpperCase()).width + 110, h: 28 });
      }
      // Nothing is named under the toolbar at the top or the card at the bottom, nor under the chips for objects off
      // screen, which sit just inside them (UniverseView, about 24 px tall).
      const inset = p.insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
      const CHIP_BAND = 24;
      placedLabels.push({ x: 0, y: 0, w: size.w, h: inset.top + CHIP_BAND });
      placedLabels.push({ x: 0, y: size.h - inset.bottom - CHIP_BAND, w: size.w, h: inset.bottom + CHIP_BAND });
      // The user's own markers: a name never lands on another object's mark.
      const marks: Rect[] = [];
      const labeled: { o: UniverseObject; x: number; y: number }[] = [];
      for (const status of order) {
        for (const o of p.objects) {
          if (o.status !== status) continue;
          const s = toScreen(v, o.at);
          if (s.x < -40 || s.y < -40 || s.x > size.w + 40 || s.y > size.h + 40) continue;
          // Too close to the Sun at this scale to be told apart from it: left out, unless it is the one selected.
          if (o.distanceLy * view.scale < 8 && o.id !== p.selectedId) continue;
          const color = pal.status[status];
          const real = o.sizeLy ? (o.sizeLy / 2) * view.scale : 0;
          if (real > 10) {
            // Big enough to see at its true size: a disc of its extent.
            ctx.fillStyle = p.isNight ? 'rgba(255,0,0,0.03)' : 'rgba(255,255,255,0.03)';
            ctx.strokeStyle = color;
            ctx.lineWidth = 1;
            ctx.beginPath();
            ctx.arc(s.x, s.y, real, 0, Math.PI * 2);
            ctx.fill();
            ctx.stroke();
          }
          ctx.strokeStyle = color;
          ctx.fillStyle = color;
          if (status === 'catalog') {
            ctx.beginPath();
            ctx.arc(s.x, s.y, 1.8, 0, Math.PI * 2);
            ctx.fill();
          } else if (status === 'wishlist') {
            ctx.lineWidth = 1.4;
            ctx.setLineDash([2.5, 2.5]);
            ctx.beginPath();
            ctx.arc(s.x, s.y, 6, 0, Math.PI * 2);
            ctx.stroke();
            ctx.setLineDash([]);
          } else {
            ctx.lineWidth = 1.4;
            ctx.beginPath();
            ctx.arc(s.x, s.y, 7, 0, Math.PI * 2);
            ctx.stroke();
            ctx.beginPath();
            ctx.arc(s.x, s.y, 2.6, 0, Math.PI * 2);
            ctx.fill();
          }
          if (o.id === p.selectedId) {
            ctx.strokeStyle = pal.selected;
            ctx.lineWidth = 2;
            ctx.beginPath();
            ctx.arc(s.x, s.y, 12, 0, Math.PI * 2);
            ctx.stroke();
          }
          if (status !== 'catalog') marks.push({ x: s.x - 8, y: s.y - 8, w: 16, h: 16 });
          if (status !== 'catalog' || o.id === p.selectedId) labeled.push({ o, x: s.x, y: s.y });
        }
      }
      // Labels: the selected first, then imaged, then the wishlist; one that would cover another is left out.
      labeled.sort((a, b) => Number(b.o.id === p.selectedId) - Number(a.o.id === p.selectedId) || (a.o.status === 'imaged' ? -1 : 1) - (b.o.status === 'imaged' ? -1 : 1));
      ctx.textAlign = 'right';
      for (const { o, x, y } of labeled) {
        ctx.font = font(13, 600);
        const nameW = ctx.measureText(o.name).width;
        ctx.font = mono(11);
        const dist = p.labels.distance(o.distanceLy);
        const distW = ctx.measureText(dist).width;
        const w = nameW + distW + 6;
        // Up and to the left of the mark, else up and to the right, else below; left out if all three cover another.
        const candidates = [
          { x: x - 12 - w, y: y - 9 - 12, w, h: 16 },
          { x: x + 12, y: y - 9 - 12, w, h: 16 },
          { x: x - w / 2, y: y + 14, w, h: 16 },
        ];
        const own = (m: Rect) => Math.abs(m.x + 8 - x) < 0.5 && Math.abs(m.y + 8 - y) < 0.5;
        const others = marks.filter(m => !own(m));
        // The selected object is always named, in its first place that fits on screen.
        const rect = candidates.find(r => r.x >= 4 && r.x + r.w <= size.w - 4 && !overlaps(r, placedLabels) && !overlaps(r, others))
          ?? (o.id === p.selectedId ? candidates.find(r => r.x >= 4 && r.x + r.w <= size.w - 4) ?? candidates[0] : undefined);
        if (!rect) continue;
        placedLabels.push(rect);
        halo(true);
        ctx.font = font(13, 600);
        ctx.fillStyle = pal.label;
        ctx.textAlign = 'left';
        paint(o.name, rect.x, rect.y + 12);
        ctx.font = mono(11);
        ctx.fillStyle = pal.labelMuted;
        paint(dist, rect.x + nameW + 6, rect.y + 12);
        halo(false);
      }

      // The arms' names, after the objects': one that would cover an object's label is left out this frame.
      if (widthLy > 12_000 && widthLy < 400_000) {
        ctx.fillStyle = pal.armLabel;
        ctx.font = font(11, 500);
        ctx.textAlign = 'center';
        for (const arm of ARMS) {
          const at = toScreen(v, armPoint(arm, arm.labelAt));
          const label = (p.labels.arms[arm.key] ?? arm.key).toUpperCase().split('').join('\u200a');
          const lw = ctx.measureText(label).width;
          const rect = { x: at.x - lw / 2, y: at.y - 11, w: lw, h: 14 };
          if (overlaps(rect, placedLabels)) continue;
          placedLabels.push(rect);
          halo(true);
          paint(label, at.x, at.y);
          halo(false);
        }
      }

      // The Sun, on top of everything.
      const glow = ctx.createRadialGradient(sun.x, sun.y, 0, sun.x, sun.y, 18);
      glow.addColorStop(0, pal.sun);
      glow.addColorStop(1, 'rgba(0,0,0,0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, 18, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = pal.sun;
      ctx.beginPath();
      ctx.arc(sun.x, sun.y, 4.5, 0, Math.PI * 2);
      ctx.fill();
      // From millions of light-years away the Galaxy's own name says where we are.
      if (widthLy > 1.5e6) { p.onView(v); return; }
      ctx.textAlign = 'left';
      halo(true);
      ctx.font = font(12, 700);
      ctx.fillStyle = pal.label;
      const sunName = p.labels.sun.toUpperCase();
      paint(sunName, sun.x + 12, sun.y + 4);
      ctx.font = mono(10);
      ctx.fillStyle = pal.labelMuted;
      ctx.font = font(12, 700);
      const sunW = ctx.measureText(sunName).width;
      ctx.font = mono(10);
      paint(`· ${p.labels.youAreHere.toUpperCase()}`, sun.x + 18 + sunW, sun.y + 4);
      halo(false);

      p.onView(v);
    };

    // A request names a place and a width for the part of the canvas the panels leave clear; the view's own center
    // is the canvas's, so it is moved by the panels' offset.
    const framed = (r: { cx: number; cy: number; widthLy: number }) => {
      const i = propsRef.current.insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
      const iw = Math.max(1, size.w - i.left - i.right);
      const ih = Math.max(1, size.h - i.top - i.bottom);
      const scale = clampScale(iw / r.widthLy);
      return {
        cx: r.cx - (i.left + iw / 2 - size.w / 2) / scale,
        cy: r.cy + (i.top + ih / 2 - size.h / 2) / scale,
        scale,
      };
    };
    const clearBox = () => {
      const i = propsRef.current.insets ?? { top: 0, right: 0, bottom: 0, left: 0 };
      return { w: Math.max(1, size.w - i.left - i.right), h: Math.max(1, size.h - i.top - i.bottom) };
    };

    apiRef.current = {
      request,
      fly: r => {
        anim = { from: { ...view }, to: framed(r), t0: performance.now() };
        request();
      },
    };

    const resize = () => {
      const w = wrap.clientWidth;
      const h = wrap.clientHeight;
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      size = { w: Math.max(1, w), h: Math.max(1, h), dpr };
      canvas.width = Math.round(size.w * dpr);
      canvas.height = Math.round(size.h * dpr);
      if (!sized) {
        const clear = clearBox();
        view = framed(homeView(clear.w, clear.h));
        sized = true;
      }
      if (raf != null) cancelAnimationFrame(raf);
      raf = null;
      draw();
    };
    resize();
    const ro = new ResizeObserver(resize);
    ro.observe(wrap);

    // Gestures, as on the dome: pointer events for mouse, pen and touch; two pointers are a pinch.
    const pointers = new Map<number, { x: number; y: number }>();
    let downAt: { x: number; y: number } | null = null;
    let moved = false;
    let pinch: { dist: number; scale: number } | null = null;
    const local = (e: PointerEvent | WheelEvent) => {
      const r = canvas.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const zoomAt = (pt: { x: number; y: number }, factor: number) => {
      const before = { x: view.cx + (pt.x - size.w / 2) / view.scale, y: view.cy - (pt.y - size.h / 2) / view.scale };
      const scale = clampScale(view.scale * factor);
      view = { scale, cx: before.x - (pt.x - size.w / 2) / scale, cy: before.y + (pt.y - size.h / 2) / scale };
      anim = null;
      request();
    };
    const onDown = (e: PointerEvent) => {
      canvas.setPointerCapture(e.pointerId);
      pointers.set(e.pointerId, local(e));
      downAt = local(e);
      moved = false;
      if (pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        pinch = { dist: Math.hypot(a.x - b.x, a.y - b.y), scale: view.scale };
      }
    };
    const onMove = (e: PointerEvent) => {
      const prev = pointers.get(e.pointerId);
      if (!prev) {
        // No button down: the user's own object within reach, for its line to the Sun.
        if (e.pointerType !== 'mouse') return;
        const at = local(e);
        const v = box();
        let best: { id: string; d: number } | null = null;
        for (const o of propsRef.current.objects) {
          if (o.status === 'catalog') continue;
          const sp = toScreen(v, o.at);
          const d = Math.hypot(sp.x - at.x, sp.y - at.y);
          if (d <= 14 && (!best || d < best.d)) best = { id: o.id, d };
        }
        const next = best?.id ?? null;
        if (next !== hoverId) { hoverId = next; request(); }
        return;
      }
      const now = local(e);
      pointers.set(e.pointerId, now);
      if (pinch && pointers.size === 2) {
        const [a, b] = [...pointers.values()];
        const factor = (Math.hypot(a.x - b.x, a.y - b.y) / pinch.dist) * (pinch.scale / view.scale);
        zoomAt({ x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, factor);
        moved = true;
        return;
      }
      if (downAt && Math.hypot(now.x - downAt.x, now.y - downAt.y) > 4) moved = true;
      view = { ...view, cx: view.cx - (now.x - prev.x) / view.scale, cy: view.cy + (now.y - prev.y) / view.scale };
      anim = null;
      request();
    };
    const onUp = (e: PointerEvent) => {
      const at = local(e);
      pointers.delete(e.pointerId);
      if (pointers.size < 2) pinch = null;
      if (!moved && pointers.size === 0) {
        // A click: the nearest marker within reach, the user's own first.
        const v = box();
        let best: { id: string; d: number; rank: number } | null = null;
        for (const o of propsRef.current.objects) {
          const s = toScreen(v, o.at);
          const d = Math.hypot(s.x - at.x, s.y - at.y);
          const rank = o.status === 'catalog' ? 1 : 0;
          if (d <= 22 && (!best || rank < best.rank || (rank === best.rank && d < best.d))) best = { id: o.id, d, rank };
        }
        propsRef.current.onSelect(best?.id ?? null);
      }
      downAt = null;
    };
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      zoomAt(local(e), Math.exp(-e.deltaY * 0.0015));
    };
    canvas.addEventListener('pointerdown', onDown);
    canvas.addEventListener('pointermove', onMove);
    const onLeave = () => { if (hoverId != null) { hoverId = null; request(); } };
    canvas.addEventListener('pointerleave', onLeave);
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      if (raf != null) cancelAnimationFrame(raf);
      if (upgrade != null) window.clearTimeout(upgrade);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
      canvas.removeEventListener('pointerleave', onLeave);
      canvas.removeEventListener('pointerup', onUp);
      canvas.removeEventListener('pointercancel', onUp);
      canvas.removeEventListener('wheel', onWheel);
    };
  }, []);

  return (
    <div ref={wrapRef} className="absolute inset-0">
      <canvas ref={canvasRef} className="block h-full w-full touch-none cursor-grab active:cursor-grabbing" role="img" aria-label={props.labels.ariaLabel} data-universe-canvas />
    </div>
  );
}

interface Rect { x: number; y: number; w: number; h: number }

function overlaps(rect: Rect, placed: Rect[]): boolean {
  return placed.some(r => rect.x < r.x + r.w && rect.x + rect.w > r.x && rect.y < r.y + r.h && rect.y + rect.h > r.y);
}
