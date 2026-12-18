/**
 * The Universe view around its canvas: chips on the edge for the user's targets out of view (click one to go there),
 * the minimap of the Milky Way from above with the view's frame on it, and the distance strip for the bottom panel.
 */
import { Tip } from '../ui/Tip';
import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { SkyDomeStatus } from '../../lib/api/catalog';
import {
  STRIP_TICKS, SUN_TO_CENTER_LY, arrowFor, edgeChips, fitObjects, stackDots, stripPosition, type ViewBox,
} from '../../lib/galaxy';
import { UniverseCanvas, type UniverseObject } from './UniverseCanvas';
import type { FlyRequest } from '../../lib/galaxy';
import { universePalette } from './universePalette';
import type { ViewInsets } from '../../lib/skyMapView';
import { GALAXY_HALF_LY, galaxyPicture } from './galaxyPainter';

interface Props {
  /** Room the panels over the map take, CSS px. */
  insets: ViewInsets;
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

export function UniverseView({ insets, objects, selectedId, isNight, distance, flyRequest, onFly, onSelect, onView, view }: Props) {
  const { t } = useTranslation('planner');
  const u = (key: string, options?: Record<string, unknown>) => t(`skyMap.universe.${key}`, options);

  const chips = useMemo(() => {
    if (!view) return [];
    const mine = objects.filter(o => o.status !== 'catalog');
    // Inside the part of the map the panels leave clear, with a little air.
    return edgeChips(view, mine.map(o => ({ item: o, at: o.at })), {
      top: insets.top + 8, right: insets.right + 20, bottom: insets.bottom + 8, left: insets.left + 20,
    }, 220);
  }, [objects, view, insets]);

  return (
    <>
      <UniverseCanvas
        insets={insets}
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
          <Tip
            key={`${Math.round(c.x)}:${Math.round(c.y)}:${items[0].id}`}
            text={items.map(o => `${o.name} · ${distance(o.distanceLy)}`).join('\n')}
            describe={false}
            className={`absolute z-10 -translate-y-1/2 ${view && c.x < 140 ? '' : view && c.x > view.w - 140 ? '-translate-x-full' : '-translate-x-1/2'}`}
            style={{ left: c.x, top: c.y }}
          >
            <button
              type="button"
              onClick={() => onFly(fitObjects(items, view ? view.w / view.h : 1))}
              className={`whitespace-nowrap rounded-full border px-2.5 py-1 font-mono text-[0.6875rem] backdrop-blur-sm transition ${
                isNight ? 'border-red-900 bg-black/70 text-red-500 hover:bg-red-950' : 'border-violet-400/40 bg-slate-950/70 text-violet-200 hover:bg-slate-900'
              }`}
              data-universe-chip
            >
              {text}
            </button>
          </Tip>
        );
      })}
    </>
  );
}

/** Wide enough that the picture fills the panel under its title and fold button. */
const MINI = 184;
const MINI_HALF_LY = 60_000;

/** The Milky Way from above, small, with the frame of what the main view shows. Click to go there. */
export function UniverseMinimap({ view, isNight, onFly, action }: { view: ViewBox | null; isNight: boolean; onFly: (r: Omit<FlyRequest, 'key'>) => void; action?: ReactNode }) {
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
    // No fill of its own: the Galaxy sits on the panel, with no darker square around it.
    ctx.clearRect(0, 0, MINI, MINI);
    // The same painting as the main view, scaled down.
    const span = MINI * (GALAXY_HALF_LY / MINI_HALF_LY);
    ctx.imageSmoothingEnabled = true;
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(galaxyPicture(isNight), MINI / 2 - span / 2, MINI / 2 - span / 2, span, span);
  }, [isNight]);

  const k = MINI / (2 * MINI_HALF_LY);
  const frame = view ? {
    w: (view.w / view.scale) * k,
    h: (view.h / view.scale) * k,
    x: MINI / 2 + view.cx * k,
    y: MINI / 2 - view.cy * k,
  } : null;
  const wider = frame && frame.w > MINI * 1.2;
  // The Sun, straight below the center as on the main view.
  const sunY = MINI / 2 + SUN_TO_CENTER_LY * k;
  const sunColor = universePalette(isNight).sun;

  return (
    <div className={`relative overflow-hidden rounded-xl border p-1.5 backdrop-blur-sm ${isNight ? 'border-red-950 bg-black/70' : 'border-slate-700/60 bg-slate-950/70'}`}>
      <div className="mb-1 flex items-center justify-between gap-1">
        <p className={`px-0.5 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] ${isNight ? 'text-red-700' : 'text-slate-400'}`}>{t('skyMap.universe.minimap')}</p>
        {action}
      </div>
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
        <span
          className="pointer-events-none absolute h-1.5 w-1.5 -translate-x-1/2 -translate-y-1/2 rounded-full ring-1 ring-black/60"
          style={{ left: MINI / 2, top: sunY, background: sunColor, boxShadow: `0 0 6px ${sunColor}` }}
          aria-hidden="true"
        />
        <span
          className={`pointer-events-none absolute -translate-y-1/2 text-[0.6875rem] font-semibold uppercase tracking-[0.14em] ${isNight ? 'text-red-600' : 'text-slate-200'}`}
          style={{ left: MINI / 2 + 6, top: sunY }}
          aria-hidden="true"
        >
          {t('skyMap.universe.sun')}
        </span>
        {frame && !wider && (
          <div
            className={`pointer-events-none absolute border ${isNight ? 'border-red-500' : 'border-white/80'}`}
            style={{ left: frame.x - frame.w / 2, top: frame.y - frame.h / 2, width: Math.max(3, frame.w), height: Math.max(3, frame.h) }}
          />
        )}
        {wider && <p className={`absolute inset-x-0 bottom-1 text-center text-[0.6875rem] ${isNight ? 'text-red-600' : 'text-slate-300'}`}>{t('skyMap.universe.wider')}</p>}
      </div>
    </div>
  );
}

/**
 * The strip of distances in the bottom panel: a log axis from 10 ly to 3 Gly, one dot per object, and a mark at the
 * width of the current view. A dot is a button: it selects the object and goes there.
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
    <div ref={wrap} className="relative w-full select-none" style={{ height: 30 + ROWS * 7 }} data-universe-strip>
      <div className={`absolute inset-x-0 h-2 rounded-full ${isNight ? 'bg-red-950' : 'bg-gradient-to-r from-slate-700/70 via-violet-900/60 to-violet-800/50'}`} style={{ top: 10 + ROWS * 7 }} />
      {viewAt !== null && (
        <span className={`absolute text-[0.625rem] ${isNight ? 'text-red-500' : 'text-rose-400'}`} style={{ left: viewAt - 4, top: 0 }} title={t('skyMap.universe.viewWidth')} aria-hidden="true">▼</span>
      )}
      {dots.map(({ item, x, row }) => (
        <Tip
          key={item.id}
          text={`${item.name} · ${distance(item.distanceLy)}`}
          describe={false}
          className="absolute -translate-x-1/2"
          style={{ left: x, top: 9 + ROWS * 7 - row * 7 }}
        >
          <button
            type="button"
            onClick={() => onPick(item)}
            tabIndex={-1}
            aria-label={`${item.name}, ${distance(item.distanceLy)}`}
            className="block h-2.5 w-2.5 rounded-full ring-1 ring-black/40 transition hover:scale-150"
            style={{ background: pal.status[item.status as SkyDomeStatus] }}
          />
        </Tip>
      ))}
      {STRIP_TICKS.filter((_, i) => width >= 520 || i % 2 === 0).map(ly => (
        <span key={ly} className={`absolute -translate-x-1/2 whitespace-nowrap font-mono text-[0.625rem] ${muted}`} style={{ left: stripPosition(ly) * width, top: 16 + ROWS * 7 }}>
          {distance(ly)}
        </span>
      ))}
    </div>
  );
}
