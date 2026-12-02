/**
 * The Universe view's canvas: the Milky Way from above at true scale, the Sun, the galactic centre, rings of distance
 * around the Sun, and every object whose distance is known, where it really is. Drag to pan, scroll or pinch to zoom,
 * from a few dozen light-years across to billions; click an object to select it.
 *
 * Like SkyDomeCanvas, the view (centre and scale) lives here, outside React's render, and is drawn on animation
 * frames; the page hears about it through onView (once per frame at most) to place the edge chips and the minimap.
 */
import { useEffect, useRef } from 'react';
import type { SkyDomeStatus } from '../../lib/api/catalog';
import {
  ARMS, SUN_POINT, SUN_TO_CENTER_LY, armPoint, galaxyStars, homeView, ringSteps, toScreen, type FlyRequest, type MapPoint, type ViewBox,
} from '../../lib/galaxy';
import { universePalette, type UniversePalette } from './universePalette';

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

/** The galaxy bitmap covers this many light-years either side of the centre. */
const GALAXY_HALF_LY = 60_000;
const GALAXY_PX = 2048;
const MIN_WIDTH_LY = 30;
const MAX_WIDTH_LY = 6e9;

function galaxyBitmap(pal: UniversePalette): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = GALAXY_PX;
  c.height = GALAXY_PX;
  const ctx = c.getContext('2d');
  if (!ctx) return c;
  const k = GALAXY_PX / (2 * GALAXY_HALF_LY);
  const stars = galaxyStars();
  const colorOf = (s: { warm: number }) => [0, 1, 2].map(i => Math.round(pal.cool[i] + (pal.warm[i] - pal.cool[i]) * s.warm)).join(',');
  // A soft glow under the arms and the bulge, so they read as arms rather than as scattered points: the same stars,
  // drawn big on a small canvas, blurred and laid underneath.
  const soft = document.createElement('canvas');
  soft.width = GALAXY_PX / 4;
  soft.height = GALAXY_PX / 4;
  const sctx = soft.getContext('2d');
  if (sctx) {
    sctx.globalCompositeOperation = 'lighter';
    for (const s of stars) {
      if (!s.arm && s.warm < 0.7) continue;
      sctx.fillStyle = `rgba(${colorOf(s)},${(s.alpha * (s.arm ? 0.07 : 0.035)).toFixed(4)})`;
      sctx.fillRect(GALAXY_PX / 8 + (s.x * k) / 4 - 1, GALAXY_PX / 8 - (s.y * k) / 4 - 1, 2.5, 2.5);
    }
    ctx.filter = 'blur(10px)';
    ctx.drawImage(soft, 0, 0, GALAXY_PX, GALAXY_PX);
    ctx.filter = 'none';
  }
  ctx.globalCompositeOperation = 'lighter';
  for (const s of stars) {
    ctx.fillStyle = `rgba(${colorOf(s)},${s.alpha.toFixed(3)})`;
    ctx.fillRect(GALAXY_PX / 2 + s.x * k, GALAXY_PX / 2 - s.y * k, s.size, s.size);
  }
  // A soft glow over the bulge.
  ctx.globalCompositeOperation = 'lighter';
  const glow = ctx.createRadialGradient(GALAXY_PX / 2, GALAXY_PX / 2, 0, GALAXY_PX / 2, GALAXY_PX / 2, 7_000 * k);
  glow.addColorStop(0, `rgba(${pal.warm.join(',')},0.18)`);
  glow.addColorStop(1, `rgba(${pal.warm.join(',')},0)`);
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, GALAXY_PX, GALAXY_PX);
  return c;
}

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
    let bitmap: { night: boolean; canvas: HTMLCanvasElement } | null = null;

    const clampScale = (scale: number) => Math.max(size.w / MAX_WIDTH_LY, Math.min(size.w / MIN_WIDTH_LY, scale));
    const box = (): ViewBox => ({ cx: view.cx, cy: view.cy, scale: view.scale, w: size.w, h: size.h });

    const request = () => {
      if (raf == null) raf = requestAnimationFrame(() => { raf = null; draw(); });
    };

    const draw = () => {
      const p = propsRef.current;
      const pal = universePalette(p.isNight);
      if (!bitmap || bitmap.night !== p.isNight) bitmap = { night: p.isNight, canvas: galaxyBitmap(pal) };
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
      const galaxyAlpha = widthLy < 1_500 ? 0.12 : widthLy < 8_000 ? 0.3 : widthLy < 40_000 ? 0.55 : 1;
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

      // Rings of distance around the Sun, labelled along the line to the centre.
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
        ctx.fillText(p.labels.distance(r), lx, ly);
        halo(false);
      }

      // Arm names, spaced capitals, while the arms read as arms.
      if (widthLy > 12_000 && widthLy < 400_000) {
        ctx.fillStyle = pal.armLabel;
        ctx.font = font(11, 500);
        ctx.textAlign = 'center';
        for (const arm of ARMS) {
          const at = toScreen(v, armPoint(arm, arm.labelAt));
          const label = (p.labels.arms[arm.key] ?? arm.key).toUpperCase().split('').join('\u200a');
          halo(true);
          ctx.fillText(label, at.x, at.y);
          halo(false);
        }
      }

      // Seen from millions of light-years, the Galaxy is a small spiral with its name.
      if (widthLy > 1.5e6) {
        ctx.globalAlpha = 0.9;
        ctx.drawImage(bitmap.canvas, center.x - 14, center.y - 14, 28, 28);
        ctx.globalAlpha = 1;
        halo(true);
        ctx.font = font(11, 600);
        ctx.fillStyle = pal.labelMuted;
        ctx.textAlign = 'left';
        ctx.fillText(p.labels.milkyWay, center.x + 18, center.y - 12);
        halo(false);
      }

      // The galactic centre.
      if (widthLy < 1.5e6) {
        ctx.strokeStyle = pal.center;
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(center.x, center.y, 7, 0, Math.PI * 2);
        ctx.moveTo(center.x - 12, center.y); ctx.lineTo(center.x + 12, center.y);
        ctx.moveTo(center.x, center.y - 12); ctx.lineTo(center.x, center.y + 12);
        ctx.stroke();
        ctx.textAlign = 'left';
        halo(true);
        ctx.font = font(12, 700);
        ctx.fillStyle = pal.label;
        const name = p.labels.galacticCenter.toUpperCase();
        ctx.fillText(name, center.x + 16, center.y + 4);
        ctx.font = mono(11);
        ctx.fillStyle = pal.labelMuted;
        ctx.font = font(12, 700);
        const nameW = ctx.measureText(name).width;
        ctx.font = mono(11);
        ctx.fillText(`· ${p.labels.distance(SUN_TO_CENTER_LY)}`, center.x + 22 + nameW, center.y + 4);
        halo(false);
      }

      // Lines from the Sun to what the user has imaged.
      ctx.strokeStyle = pal.line;
      ctx.lineWidth = 0.8;
      for (const o of p.objects) {
        // Inside the Galaxy only: a line to a galaxy millions of light-years off would cross the whole map.
        if (o.status !== 'imaged' || o.distanceLy > 200_000 || o.distanceLy * view.scale < 8) continue;
        const s = toScreen(v, o.at);
        ctx.beginPath();
        ctx.moveTo(sun.x, sun.y);
        ctx.lineTo(s.x, s.y);
        ctx.stroke();
      }

      // The objects: catalog dots first, then the wishlist and the imaged on top.
      const order: SkyDomeStatus[] = ['catalog', 'wishlist', 'imaged'];
      const placedLabels: { x: number; y: number; w: number; h: number }[] = [];
      const labelled: { o: UniverseObject; x: number; y: number }[] = [];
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
            ctx.fillStyle = 'rgba(255,255,255,0.03)';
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
          if (status !== 'catalog' || o.id === p.selectedId) labelled.push({ o, x: s.x, y: s.y });
        }
      }
      // Labels: the selected first, then imaged, then the wishlist; one that would cover another is left out.
      labelled.sort((a, b) => Number(b.o.id === p.selectedId) - Number(a.o.id === p.selectedId) || (a.o.status === 'imaged' ? -1 : 1) - (b.o.status === 'imaged' ? -1 : 1));
      ctx.textAlign = 'right';
      for (const { o, x, y } of labelled) {
        ctx.font = font(13, 600);
        const nameW = ctx.measureText(o.name).width;
        ctx.font = mono(11);
        const dist = p.labels.distance(o.distanceLy);
        const distW = ctx.measureText(dist).width;
        const w = nameW + distW + 6;
        const rect = { x: x - 12 - w, y: y - 9 - 12, w, h: 16 };
        if (placedLabels.some(r => rect.x < r.x + r.w && rect.x + rect.w > r.x && rect.y < r.y + r.h && rect.y + rect.h > r.y)) continue;
        placedLabels.push(rect);
        halo(true);
        ctx.font = font(13, 600);
        ctx.fillStyle = pal.label;
        ctx.textAlign = 'left';
        ctx.fillText(o.name, rect.x, y - 9);
        ctx.font = mono(11);
        ctx.fillStyle = pal.labelMuted;
        ctx.fillText(dist, rect.x + nameW + 6, y - 9);
        halo(false);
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
      ctx.fillText(sunName, sun.x + 12, sun.y + 4);
      ctx.font = mono(10);
      ctx.fillStyle = pal.labelMuted;
      ctx.font = font(12, 700);
      const sunW = ctx.measureText(sunName).width;
      ctx.font = mono(10);
      ctx.fillText(`· ${p.labels.youAreHere.toUpperCase()}`, sun.x + 18 + sunW, sun.y + 4);
      halo(false);

      p.onView(v);
    };

    const fitWidth = (widthLy: number) => size.w / widthLy;

    apiRef.current = {
      request,
      fly: r => {
        anim = { from: { ...view }, to: { cx: r.cx, cy: r.cy, scale: clampScale(fitWidth(r.widthLy)) }, t0: performance.now() };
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
        const home = homeView(size.w, size.h);
        view = { cx: home.cx, cy: home.cy, scale: fitWidth(home.widthLy) };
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
      if (!prev) return;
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
          if (d <= 14 && (!best || rank < best.rank || (rank === best.rank && d < best.d))) best = { id: o.id, d, rank };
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
    canvas.addEventListener('pointerup', onUp);
    canvas.addEventListener('pointercancel', onUp);
    canvas.addEventListener('wheel', onWheel, { passive: false });
    return () => {
      ro.disconnect();
      if (raf != null) cancelAnimationFrame(raf);
      canvas.removeEventListener('pointerdown', onDown);
      canvas.removeEventListener('pointermove', onMove);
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
