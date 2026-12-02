/**
 * The Universe view around its canvas: chips on the edge for the user's targets out of view (click one to go there),
 * the minimap of the Milky Way from above with the view's frame on it, and the distance strip for the bottom panel.
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { SkyDomeStatus } from '../../lib/api/catalog';
import {
  STRIP_REGIONS, STRIP_TICKS, arrowFor, edgeChips, fitObjects, galaxyStars, stackDots, stripPosition, type ViewBox,
} from '../../lib/galaxy';
import { UniverseCanvas, type UniverseObject } from './UniverseCanvas';
import type { FlyRequest } from '../../lib/galaxy';
import { universePalette } from './universePalette';

interface Props {
  objects: UniverseObject[];
  selectedId: string | null;
  isNight: boolean;
  distance: (ly: number) => string;
  flyRequest: FlyRequest | null;
  onFly: (r: Omit<FlyRequest, 'key'>) => void;
  onSelect: (id: string | null) => void;
  onView: (view: ViewBox) => void;
  view: ViewBox | null;
}

export function UniverseView({ objects, selectedId, isNight, distance, flyRequest, onFly, onSelect, onView, view }: Props) {
  const { t } = useTranslation('planner');
  const u = (key: string, options?: Record<string, unknown>) => t(`skyMap.universe.${key}`, options);

  const chips = useMemo(() => {
    if (!view) return [];
    const mine = objects.filter(o => o.status !== 'catalog');
    // Clear of the top bar, and above the bottom panel where it floats over the map (from md up).
    const wide = view.w >= 720;
    return edgeChips(view, mine.map(o => ({ item: o, at: o.at })), { top: 78, right: 20, bottom: wide ? 232 : 28, left: 20 }, 220);
  }, [objects, view]);

  return (
    <>
      <UniverseCanvas
        objects={objects}
        selectedId={selectedId}
        isNight={isNight}
        flyRequest={flyRequest}
        onSelect={onSelect}
        onView={onView}
        labels={{
          galacticCenter: u('galacticCenter'),
          milkyWay: u('region.milkyWay'),
          sun: u('sun'),
          youAreHere: u('youAreHere'),
          arms: {
            perseus: u('arms.perseus'), sagittariusCarina: u('arms.sagittariusCarina'), scutumCentaurus: u('arms.scutumCentaurus'),
            norma: u('arms.norma'), outer: u('arms.outer'), local: u('arms.local'),
          },
          ariaLabel: u('canvasLabel'),
          distance,
        }}
      />
      {chips.map(c => {
        const items = c.items;
        const ds = items.map(o => o.distanceLy);
        const lo = Math.min(...ds);
        const hi = Math.max(...ds);
        const range = lo === hi ? distance(lo) : `${distance(lo).replace(/\s\S+$/, '')}–${distance(hi)}`;
        const text = `${arrowFor(c.angle)} ${items[0].name}${items.length > 1 ? ` +${items.length - 1}` : ''} · ${range}`;
        return (
          <button
            key={`${Math.round(c.x)}:${Math.round(c.y)}:${items[0].id}`}
            type="button"
            onClick={() => onFly(fitObjects(items, view ? view.w / view.h : 1))}
            title={items.map(o => `${o.name} · ${distance(o.distanceLy)}`).join('\n')}
            className={`absolute z-10 -translate-y-1/2 whitespace-nowrap ${view && c.x < 140 ? '' : view && c.x > view.w - 140 ? '-translate-x-full' : '-translate-x-1/2'} rounded-full border px-2.5 py-1 font-mono text-[0.6875rem] backdrop-blur-sm transition ${
              isNight ? 'border-red-900 bg-black/70 text-red-500 hover:bg-red-950' : 'border-violet-400/40 bg-slate-950/70 text-violet-200 hover:bg-slate-900'
            }`}
            style={{ left: c.x, top: c.y }}
            data-universe-chip
          >
            {text}
          </button>
        );
      })}
    </>
  );
}

const MINI = 132;
const MINI_HALF_LY = 60_000;

/** The Milky Way from above, small, with the frame of what the main view shows. Click to go there. */
export function UniverseMinimap({ view, isNight, onFly }: { view: ViewBox | null; isNight: boolean; onFly: (r: Omit<FlyRequest, 'key'>) => void }) {
  const { t } = useTranslation('planner');
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    const ctx = c?.getContext('2d');
    if (!c || !ctx) return;
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    c.width = MINI * dpr;
    c.height = MINI * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    const pal = universePalette(isNight);
    ctx.fillStyle = pal.background;
    ctx.fillRect(0, 0, MINI, MINI);
    ctx.globalCompositeOperation = 'lighter';
    const k = MINI / (2 * MINI_HALF_LY);
    for (const s of galaxyStars()) {
      const mix = (i: number) => Math.round(pal.cool[i] + (pal.warm[i] - pal.cool[i]) * s.warm);
      ctx.fillStyle = `rgba(${mix(0)},${mix(1)},${mix(2)},${(s.alpha * 0.6).toFixed(3)})`;
      ctx.fillRect(MINI / 2 + s.x * k, MINI / 2 - s.y * k, 0.8, 0.8);
    }
    ctx.globalCompositeOperation = 'source-over';
  }, [isNight]);

  const k = MINI / (2 * MINI_HALF_LY);
  const frame = view ? {
    w: (view.w / view.scale) * k,
    h: (view.h / view.scale) * k,
    x: MINI / 2 + view.cx * k,
    y: MINI / 2 - view.cy * k,
  } : null;
  const wider = frame && frame.w > MINI * 1.2;

  return (
    <div className={`relative overflow-hidden rounded-xl border p-1.5 backdrop-blur-sm ${isNight ? 'border-red-950 bg-black/70' : 'border-slate-700/60 bg-slate-950/70'}`}>
      <p className={`mb-1 px-0.5 text-[0.5625rem] font-semibold uppercase tracking-[0.14em] ${isNight ? 'text-red-700' : 'text-slate-400'}`}>{t('skyMap.universe.minimap')}</p>
      <div className="relative" style={{ width: MINI, height: MINI }}>
        <canvas
          ref={ref}
          style={{ width: MINI, height: MINI }}
          className="block cursor-pointer rounded-lg"
          aria-label={t('skyMap.universe.minimap')}
          onClick={e => {
            const r = e.currentTarget.getBoundingClientRect();
            const x = (e.clientX - r.left - MINI / 2) / k;
            const y = -(e.clientY - r.top - MINI / 2) / k;
            onFly({ cx: x, cy: y, widthLy: view ? Math.min(view.w / view.scale, 80_000) : 60_000 });
          }}
        />
        {frame && !wider && (
          <div
            className={`pointer-events-none absolute border ${isNight ? 'border-red-500' : 'border-white/80'}`}
            style={{ left: frame.x - frame.w / 2, top: frame.y - frame.h / 2, width: Math.max(3, frame.w), height: Math.max(3, frame.h) }}
          />
        )}
        {wider && <p className={`absolute inset-x-0 bottom-1 text-center text-[0.5625rem] ${isNight ? 'text-red-600' : 'text-slate-300'}`}>{t('skyMap.universe.wider')}</p>}
      </div>
    </div>
  );
}

/**
 * The strip of distances in the bottom panel: a log axis from 10 ly to 3 Gly, one dot per object, the four stretches
 * named under it, and a mark at the width of the current view. A dot is a button: it selects the object and goes there.
 */
export function DistanceStrip({ objects, view, isNight, onPick, distance }: {
  objects: UniverseObject[];
  view: ViewBox | null;
  isNight: boolean;
  onPick: (o: UniverseObject) => void;
  distance: (ly: number) => string;
}) {
  const { t } = useTranslation('planner');
  const wrap = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  useEffect(() => {
    const el = wrap.current;
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const pal = universePalette(isNight);
  const ROWS = 5;
  const dots = useMemo(() => {
    const mine = objects.filter(o => o.status !== 'catalog');
    const stacked = stackDots(mine.map(o => ({ item: o, ly: o.distanceLy })), width);
    const catalog = stackDots(objects.filter(o => o.status === 'catalog').map(o => ({ item: o, ly: o.distanceLy })), width, 9);
    // The catalog fills what rows the user's own leave, and no more.
    const used = Math.max(0, ...stacked.map(d => d.row + 1));
    return [...stacked, ...catalog.filter(d => d.row + used < ROWS).map(d => ({ ...d, row: d.row + used }))].filter(d => d.row < ROWS);
  }, [objects, width]);
  const viewAt = view ? stripPosition(view.w / view.scale) * width : null;
  const muted = isNight ? 'text-red-800' : 'text-slate-500';

  return (
    <div ref={wrap} className="relative w-full select-none" style={{ height: 30 + ROWS * 7 + 26 }} data-universe-strip>
      <div className={`absolute inset-x-0 h-2 rounded-full ${isNight ? 'bg-red-950' : 'bg-gradient-to-r from-slate-700/70 via-violet-900/60 to-violet-800/50'}`} style={{ top: 10 + ROWS * 7 }} />
      {viewAt !== null && (
        <span className={`absolute text-[0.625rem] ${isNight ? 'text-red-500' : 'text-rose-400'}`} style={{ left: viewAt - 4, top: 0 }} title={t('skyMap.universe.viewWidth')} aria-hidden="true">▼</span>
      )}
      {dots.map(({ item, x, row }) => (
        <button
          key={item.id}
          type="button"
          onClick={() => onPick(item)}
          title={`${item.name} · ${distance(item.distanceLy)}`}
          aria-label={`${item.name}, ${distance(item.distanceLy)}`}
          className="absolute h-2.5 w-2.5 -translate-x-1/2 rounded-full ring-1 ring-black/40 transition hover:scale-150"
          style={{ left: x, top: 9 + ROWS * 7 - row * 7, background: pal.status[item.status as SkyDomeStatus] }}
        />
      ))}
      {STRIP_TICKS.filter((_, i) => width >= 520 || i % 2 === 0).map(ly => (
        <span key={ly} className={`absolute -translate-x-1/2 whitespace-nowrap font-mono text-[0.625rem] ${muted}`} style={{ left: stripPosition(ly) * width, top: 16 + ROWS * 7 }}>
          {distance(ly)}
        </span>
      ))}
      {width >= 420 && STRIP_REGIONS.map(r => (
        <span
          key={r.key}
          className={`absolute -translate-x-1/2 text-[0.5625rem] font-semibold uppercase tracking-[0.14em] ${muted}`}
          style={{ left: ((stripPosition(r.from) + stripPosition(r.to)) / 2) * width, top: 30 + ROWS * 7 }}
        >
          {t(`skyMap.universe.region.${r.key}`)}
        </span>
      ))}
    </div>
  );
}
