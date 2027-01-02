/**
 * The 12/8/1-column widget grid and its edit affordances. Dragging reorders; resizing snaps to the
 * sizes the registry declares. Every action also has a menu or keyboard equivalent.
 */
import { useContext, useEffect, useRef, useState, type CSSProperties, type PointerEvent as ReactPointerEvent, type ReactNode } from 'react';
import { Tip } from '../ui/Tip';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import {
  DndContext, DragOverlay, KeyboardSensor, MeasuringStrategy, PointerSensor, pointerWithin, useSensor, useSensors,
  type DragMoveEvent, type KeyboardCoordinateGetter, type Modifier,
} from '@dnd-kit/core';
import { usePopupKeys } from '../../hooks/usePopupKeys';
import { SortableContext, arrayMove, useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDown, ArrowUp, Check, GripVertical, LayoutGrid, MoreHorizontal, Plus, Trash2, X } from 'lucide-react';
import type { ObservingSite } from '../../lib/api/sites';
import { forecastHref } from '../../lib/forecastTab';
import type { HomeData } from './useHomeData';
import {
  HOME_MAX_WIDGETS, HOME_WIDGETS, cloneHomeLayout, fitIntoGap, isFlushWidget, snapSize, widgetSpan,
  type BuiltInDashboardId, type HomeWidgetType, type PlacedHomeWidget, type ResizeAxis, type WidgetSize,
} from './homeWidgets';
import { HomeWidgetBody } from './WidgetBodies';
import { HomeNotifyContext } from './homeNotify';
import { useTheme } from '../../hooks/useTheme';
import { useClickOutside } from '../../hooks/useClickOutside';
import { buttonClass } from '../ui/buttonClass';

// A two-row widget has to hold three list rows and its link.
const ROW = 84;
const GAP = 12;
const LONG_PRESS_MS = 500;

const ARROW_STEP: Record<string, number> = { ArrowLeft: -1, ArrowUp: -1, ArrowRight: 1, ArrowDown: 1 };

/** Hangs the drag chip just below and right of the pointer, wherever on the tile the drag began. */
const chipAtPointer: Modifier = ({ activatorEvent, draggingNodeRect, transform }) => {
  if (!activatorEvent || !draggingNodeRect || !('clientX' in activatorEvent)) return transform;
  const { clientX, clientY } = activatorEvent as PointerEvent;
  return { ...transform, x: transform.x + clientX - draggingNodeRect.left - 24, y: transform.y + clientY - draggingNodeRect.top - 24 };
};

/** A tile-shaped icon for a size in the menu. */
function SizeGlyph({ size }: { size: WidgetSize }) {
  return (
    <span className="relative h-4 w-6 shrink-0 border border-current opacity-60" aria-hidden="true">
      <span className="absolute left-px top-px bg-current" style={{ width: `${(size.w / 12) * 100}%`, height: `${(Math.min(6, size.h) / 6) * 100}%`, maxWidth: 'calc(100% - 2px)', maxHeight: 'calc(100% - 2px)' }} />
    </span>
  );
}

const WIDGET_HREF: Record<HomeWidgetType, string> = {
  forecast: forecastHref('tonight'),
  bestWindow: forecastHref('tonight'),
  timeline: forecastHref('tonight'),
  shoot: '/planner',
  weather: forecastHref('tonight'),
  spotlight: '/library/gallery',
  lastNight: '/library',
  processing: '/library',
  catalog: '/catalogs',
  health: '/backup',
  events: '/sky',
  recent: '/library',
  moon: forecastHref('tonight'),
  suggested: '/planner',
  iss: forecastHref('events'),
  storage: '/storage',
  backup: '/settings?tab=storage&section=backups',
  lightPollution: forecastHref('tonight'),
  hourly: forecastHref('tonight'),
  targetGrid: '/planner',
  control: '/control',
  rigCare: '/control',
};

const MOBILE_MIN: Record<HomeWidgetType, number> = {
  forecast: 170,
  bestWindow: 120,
  timeline: 96,
  shoot: 350,
  weather: 286,
  spotlight: 260,
  lastNight: 188,
  processing: 188,
  catalog: 188,
  health: 154,
  events: 188,
  recent: 210,
  moon: 172,
  suggested: 188,
  iss: 96,
  storage: 96,
  backup: 96,
  lightPollution: 120,
  hourly: 360,
  targetGrid: 460,
  control: 190,
  rigCare: 120,
};

interface Props {
  layout: PlacedHomeWidget[];
  data: HomeData;
  site: ObservingSite | null;
  breakpoint: 'lg' | 'md' | 'sm';
  /** How much the board is zoomed; pointer distances have to be corrected by it. */
  scale: number;
  editMode: boolean;
  onLayoutChange: (layout: PlacedHomeWidget[]) => void;
  onToggleEdit: () => void;
  onAdd: () => void;
  /** Fills an empty board from a built-in. */
  onUsePreset: (id: BuiltInDashboardId) => void;
  onRemove: (type: HomeWidgetType) => void;
}

function MenuButton({ label, onClick, active, children, danger, buttonRef }: { label: string; onClick: () => void; active?: boolean; children: ReactNode; danger?: boolean; buttonRef?: React.Ref<HTMLButtonElement> }) {
  return (
    <Tip text={label} describe={false} className="inline-flex shrink-0">
      <button
        ref={buttonRef}
        type="button"
        aria-label={label}
        onClick={onClick}
        className={`grid h-6 w-6 pointer-coarse:h-9 pointer-coarse:w-9 shrink-0 place-items-center rounded-lg transition ${
          active ? 'bg-slate-800 text-accent-400' : danger ? 'text-slate-500 hover:bg-red-500/10 hover:text-red-400' : 'text-slate-500 hover:bg-slate-800 hover:text-slate-200'
        }`}
      >
        {children}
      </button>
    </Tip>
  );
}

function WidgetCard({
  widget, data, site, breakpoint, scale, editMode, onRemove, onMove, onResize, onToggleEdit,
}: {
  widget: PlacedHomeWidget;
  data: HomeData;
  site: ObservingSite | null;
  breakpoint: 'lg' | 'md' | 'sm';
  scale: number;
  editMode: boolean;
  onRemove: (type: HomeWidgetType) => void;
  onMove: (type: HomeWidgetType, delta: number) => void;
  onResize: (type: HomeWidgetType, size: WidgetSize) => void;
  onToggleEdit: () => void;
}) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  const def = HOME_WIDGETS[widget.type];
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: widget.type, disabled: !editMode, animateLayoutChanges: () => true,
  });
  /** The size a resize or a hovered menu entry would give, drawn as an outline before it happens. */
  const [previewSize, setPreviewSize] = useState<WidgetSize | null>(null);
  const [outline, setOutline] = useState<{ width: number; height: number } | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const menuRef = useRef<HTMLDivElement | null>(null);
  const menuPanelRef = useRef<HTMLDivElement | null>(null);
  const menuTriggerRef = useRef<HTMLButtonElement | null>(null);
  const cardRef = useRef<HTMLElement | null>(null);
  const pressTimer = useRef<number | undefined>(undefined);
  const pressStart = useRef<{ x: number; y: number } | null>(null);
  const longPressed = useRef(false);

  const closeMenu = () => { setMenuOpen(false); clearPreview(); };
  useClickOutside([menuRef], closeMenu, { closeOnEscape: true });
  const onMenuKeyDown = usePopupKeys({ open: menuOpen, containerRef: menuPanelRef, triggerRef: menuTriggerRef, onClose: closeMenu });
  useEffect(() => () => window.clearTimeout(pressTimer.current), []);

  const size = widget.size;
  const span = widgetSpan(size.w, breakpoint);
  const compact = size.h === 1;
  // On a phone every widget is full width, so it draws its standard layout whatever size was saved.
  const shown = breakpoint === 'sm' ? { ...widget, size: def.defaultSize } : widget;
  const flush = isFlushWidget(widget.type);
  const Icon = def.icon;

  const setRef = (node: HTMLElement | null) => { setNodeRef(node); cardRef.current = node; };

  /** One grid step in screen pixels, read off the card as it is drawn, so the board's zoom is already in it. */
  const gridStep = () => {
    const card = cardRef.current;
    if (!card?.parentElement) return null;
    const rect = card.getBoundingClientRect();
    const gap = (parseFloat(getComputedStyle(card.parentElement).columnGap) || GAP) * scale;
    return { x: (rect.width + gap) / span, y: (rect.height + gap) / size.h, gap };
  };

  const showPreview = (next: WidgetSize) => {
    const step = gridStep();
    if (!step) return;
    setPreviewSize(next);
    setOutline({ width: (widgetSpan(next.w, breakpoint) * step.x - step.gap) / scale, height: (next.h * step.y - step.gap) / scale });
  };

  function clearPreview() {
    setPreviewSize(null);
    setOutline(null);
  }

  const startResize = (axis: ResizeAxis) => (event: ReactPointerEvent) => {
    if (!editMode || breakpoint === 'sm') return;
    event.preventDefault();
    event.stopPropagation();
    const step = gridStep();
    if (!step) return;
    const startX = event.clientX, startY = event.clientY;
    let next = widget.size;
    showPreview(next);

    const move = (ev: PointerEvent) => {
      next = snapSize(def.sizes, widget.size, Math.round((ev.clientX - startX) / step.x), Math.round((ev.clientY - startY) / step.y), axis, breakpoint);
      showPreview(next);
    };
    const stop = (commit: boolean) => {
      window.removeEventListener('pointermove', move);
      window.removeEventListener('pointerup', up);
      window.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', escape);
      clearPreview();
      if (commit && (next.w !== widget.size.w || next.h !== widget.size.h)) onResize(widget.type, next);
    };
    const up = () => stop(true);
    const cancel = () => stop(false);
    const escape = (ev: KeyboardEvent) => { if (ev.key === 'Escape') stop(false); };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', escape);
  };

  const stepSize = (delta: number) => {
    const i = def.sizes.findIndex(s => s.w === widget.size.w && s.h === widget.size.h);
    resize(def.sizes[Math.min(def.sizes.length - 1, Math.max(0, i + delta))]);
  };

  // Holding a finger on a widget opens edit mode, as on a phone's home screen.
  const endPress = () => { window.clearTimeout(pressTimer.current); pressStart.current = null; };
  const startPress = (event: ReactPointerEvent) => {
    longPressed.current = false;
    if (editMode || event.pointerType !== 'touch') return;
    pressStart.current = { x: event.clientX, y: event.clientY };
    pressTimer.current = window.setTimeout(() => { longPressed.current = true; onToggleEdit(); }, LONG_PRESS_MS);
  };
  const movePress = (event: ReactPointerEvent) => {
    const from = pressStart.current;
    if (from && Math.hypot(event.clientX - from.x, event.clientY - from.y) > 10) endPress();
  };

  const style: CSSProperties = {
    gridColumn: `span ${span}`,
    gridRow: breakpoint === 'sm' ? 'auto' : `span ${size.h}`,
    // Translate only: a stretch would draw a small widget at the size of whatever it passes over.
    // The zoom would multiply the offset, so it is divided back out.
    transform: isDragging ? undefined : CSS.Translate.toString(transform && { ...transform, x: transform.x / scale, y: transform.y / scale }),
    transition,
    zIndex: outline ? 30 : undefined,
    minHeight: breakpoint === 'sm' ? MOBILE_MIN[widget.type] : undefined,
    height: breakpoint === 'sm' && widget.type === 'spotlight' ? MOBILE_MIN.spotlight : undefined,
  };

  const move = (delta: number) => {
    onMove(widget.type, delta);
    setMenuOpen(false);
  };

  const resize = (next: WidgetSize) => {
    onResize(widget.type, next);
    closeMenu();
  };

  const cardTone = isDark
    ? 'border-slate-800 bg-slate-900 hover:border-slate-700'
    : 'border-slate-200 bg-white hover:border-slate-300';

  return (
    <article
      ref={setRef}
      className={`group relative flex min-w-0 flex-col rounded-2xl border ${cardTone} ${isDragging ? 'opacity-40 outline-2 outline-dashed outline-accent-500' : editMode ? 'outline outline-1 outline-dashed outline-accent-500/35' : ''}`}
      style={style}
      onPointerDown={startPress}
      onPointerMove={movePress}
      onPointerUp={endPress}
      onPointerCancel={endPress}
      onContextMenu={e => { if (pressStart.current || longPressed.current) e.preventDefault(); }}
      // The tap that ends a long press must not also follow the link under the finger.
      onClickCapture={e => { if (longPressed.current) { longPressed.current = false; e.preventDefault(); e.stopPropagation(); } }}
      aria-labelledby={`home-widget-${widget.type}`}
      data-home-widget={widget.type}
    >
      <header className={`flex shrink-0 items-center gap-2 px-3 ${compact ? 'h-[30px] pointer-coarse:h-9' : 'h-11'} ${isDark ? 'border-b border-slate-800/70' : 'border-b border-slate-100'}`}>
        {editMode ? (
          <button
            type="button"
            className="grid h-6 w-5 -ml-1 pointer-coarse:h-9 pointer-coarse:w-9 shrink-0 cursor-grab place-items-center rounded-lg text-slate-500 hover:bg-slate-800 hover:text-accent-400 active:cursor-grabbing"
            aria-label={t('board.dragHandle', { name: t(def.titleKey) })}
            {...attributes}
            {...listeners}
          >
            <GripVertical className="h-3.5 w-3.5" />
          </button>
        ) : (
          <Icon className={`h-3.5 w-3.5 shrink-0 ${isDark ? 'text-slate-400' : 'text-slate-500'}`} aria-hidden="true" />
        )}
        <h2 id={`home-widget-${widget.type}`} className={`truncate font-display ${compact || (breakpoint !== 'sm' && size.w <= 2) ? 'text-[0.625rem] tracking-[0.08em]' : 'text-[0.6875rem] tracking-[0.12em]'} font-semibold uppercase ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>
          {t(def.titleKey)}
        </h2>
        <div ref={menuRef} className="relative ml-auto flex shrink-0 items-center gap-0.5">
          {editMode && (breakpoint === 'sm' || size.w > 2) && <span className="mr-1 rounded-full bg-slate-800 px-1 py-0.5 text-[0.625rem] tabular-nums text-slate-400">{size.w}×{size.h}</span>}
          <MenuButton label={t('board.options', { name: t(def.titleKey) })} active={menuOpen} onClick={() => setMenuOpen(v => !v)} buttonRef={menuTriggerRef}>
            <MoreHorizontal className="h-3.5 w-3.5" />
          </MenuButton>
          {/* A two-column widget has no room for it; the menu still removes. */}
          {editMode && (breakpoint === 'sm' || size.w > 2) && (
            <MenuButton label={t('board.remove', { name: t(def.titleKey) })} onClick={() => onRemove(widget.type)} danger>
              <X className="h-3.5 w-3.5" />
            </MenuButton>
          )}
          {menuOpen && (
            <div ref={menuPanelRef} onKeyDown={onMenuKeyDown} className={`absolute right-0 top-full z-50 mt-1 w-52 rounded-xl border p-1 shadow-2xl ${isDark ? 'border-slate-700 bg-slate-900' : 'border-slate-200 bg-white'}`} role="menu" aria-label={t('board.options', { name: t(def.titleKey) })}>
              <Link to={WIDGET_HREF[widget.type]} role="menuitem" onClick={() => setMenuOpen(false)} className={`flex items-center gap-2 rounded-lg px-2 py-1.5 text-xs ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                <LayoutGrid className="h-3.5 w-3.5" /> {t('board.open')}
              </Link>
              {editMode ? (
                <>
                  <div className={`my-1 h-px ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
                  <div className="px-2 py-1 text-[0.625rem] font-semibold uppercase tracking-wider text-slate-500">{t('board.size')}</div>
                  {def.sizes.map(s => (
                    <button key={`${s.w}x${s.h}`} type="button" role="menuitemradio" aria-checked={s.w === widget.size.w && s.h === widget.size.h} onClick={() => resize(s)} onPointerEnter={() => showPreview(s)} onPointerLeave={clearPreview} onFocus={() => showPreview(s)} onBlur={clearPreview} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                      <SizeGlyph size={s} />
                      {s.w} × {s.h}
                      {s.w === widget.size.w && s.h === widget.size.h && <Check className="ml-auto h-3 w-3" />}
                    </button>
                  ))}
                  <div className={`my-1 h-px ${isDark ? 'bg-slate-800' : 'bg-slate-200'}`} />
                  <button type="button" role="menuitem" onClick={() => move(-1)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}><ArrowUp className="h-3.5 w-3.5" /> {t('board.moveEarlier')}</button>
                  <button type="button" role="menuitem" onClick={() => move(1)} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}><ArrowDown className="h-3.5 w-3.5" /> {t('board.moveLater')}</button>
                  <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onRemove(widget.type); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs text-red-400 hover:bg-red-500/10"><Trash2 className="h-3.5 w-3.5" /> {t('board.removeWidget')}</button>
                </>
              ) : (
                <button type="button" role="menuitem" onClick={() => { setMenuOpen(false); onToggleEdit(); }} className={`flex w-full items-center gap-2 rounded-lg px-2 py-1.5 text-xs ${isDark ? 'text-slate-300 hover:bg-slate-800' : 'text-slate-600 hover:bg-slate-100'}`}>
                  <LayoutGrid className="h-3.5 w-3.5" /> {t('board.customizeBoard')}
                </button>
              )}
            </div>
          )}
        </div>
      </header>

      <div className={`relative min-h-0 flex-1 ${flush ? 'overflow-hidden rounded-b-2xl' : `overflow-hidden px-3 ${compact ? 'py-1' : 'py-2'}`}`}>
        <HomeWidgetBody data={data} site={site} widget={shown} fixedHeight={breakpoint !== 'sm'} />
      </div>

      {editMode && breakpoint !== 'sm' && (
        <>
          {/* The edges are for the pointer; the corner also takes the arrow keys. */}
          <div aria-hidden="true" data-resize="x" onPointerDown={startResize('x')} className="absolute bottom-6 right-0 top-11 z-10 w-2 cursor-ew-resize touch-none rounded-full hover:bg-accent-500/40" />
          <div aria-hidden="true" data-resize="y" onPointerDown={startResize('y')} className="absolute bottom-0 left-4 right-6 z-10 h-2 cursor-ns-resize touch-none rounded-full hover:bg-accent-500/40" />
          <div
            role="button"
            tabIndex={0}
            data-resize="both"
            aria-label={t('board.resizeWidget', { name: t(def.titleKey) })}
            onPointerDown={startResize('both')}
            onKeyDown={e => {
              if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                stepSize(1);
              }
              if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
                e.preventDefault();
                stepSize(-1);
              }
            }}
            className="absolute bottom-0.5 right-0.5 z-20 grid h-6 w-6 cursor-nwse-resize touch-none place-items-center rounded-lg text-accent-500/70 hover:text-accent-400 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-500/60"
          >
            <span className="h-2.5 w-2.5 rounded-br-sm border-b-2 border-r-2 border-current" />
          </div>
        </>
      )}

      {outline && previewSize && (
        <div className="pointer-events-none absolute -left-px -top-px z-20 rounded-2xl border-2 border-accent-500 bg-accent-500/10" style={outline} data-resize-preview>
          <span className="absolute bottom-1.5 right-1.5 rounded-full bg-slate-950/90 px-2 py-0.5 text-xs font-semibold tabular-nums text-accent-400">{previewSize.w}×{previewSize.h}</span>
        </div>
      )}
    </article>
  );
}

/** The board's buttons. They sit in the page header, so the page has one header, not two. */
export function BoardControls({
  editMode, name, onAdd, onCancel, onDone, dashboards,
}: Pick<Props, 'editMode' | 'onAdd'> & {
  /** The dashboard being arranged. */
  name: string;
  onCancel: () => void;
  onDone: () => void;
  dashboards: ReactNode;
}) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();

  // Outside edit mode the dashboard menu is the only control. While editing, the name takes its place: opening another
  // dashboard has to wait for Done or Cancel.
  if (!editMode) return <>{dashboards}</>;
  return (
    <>
      {/* On its own line where the buttons are under the title, so they stay together. */}
      <span title={name} className={`truncate text-sm font-medium max-[899px]:w-full min-[900px]:mr-1 min-[900px]:max-w-[14rem] ${isDark ? 'text-slate-300' : 'text-slate-600'}`}>{name}</span>
      <button type="button" onClick={onAdd} className={buttonClass('secondary', 'md', isDark)}><Plus className="h-4 w-4" /> {t('board.add')}</button>
      <button type="button" onClick={onCancel} className={buttonClass('secondary', 'md', isDark)}>{t('board.cancel')}</button>
      <button type="button" onClick={onDone} className={buttonClass('primary', 'md', isDark)}><Check className="h-4 w-4" /> {t('board.done')}</button>
    </>
  );
}

export function HomeBoard({
  layout, data, site, breakpoint, scale, editMode, onLayoutChange, onToggleEdit, onAdd, onUsePreset, onRemove,
}: Props) {
  const { t } = useTranslation('home');
  const { isDark } = useTheme();
  // While dragging, the board shows the order as it would be dropped; nothing is saved until the drop.
  const [drag, setDrag] = useState<{ id: HomeWidgetType; order: PlacedHomeWidget[] } | null>(null);
  /** Where the last swap happened. A bigger widget is still under the pointer after trading places, so it would swap straight back. */
  const swappedIn = useRef<{ left: number; top: number; width: number; height: number } | null>(null);
  const notify = useContext(HomeNotifyContext);
  const gridRef = useRef<HTMLDivElement | null>(null);
  const pointer = useRef<{ x: number; y: number } | null>(null);
  const dragging = drag !== null;
  useEffect(() => {
    if (!dragging) return;
    const track = (event: PointerEvent) => { pointer.current = { x: event.clientX, y: event.clientY }; };
    window.addEventListener('pointermove', track, true);
    return () => { window.removeEventListener('pointermove', track, true); pointer.current = null; };
  }, [dragging]);

  /** The grid cell under the pointer. */
  const pointerCell = () => {
    const grid = gridRef.current;
    if (!grid || !pointer.current || breakpoint === 'sm') return null;
    const rect = grid.getBoundingClientRect();
    const style = getComputedStyle(grid);
    const gap = (parseFloat(style.columnGap) || GAP) * scale;
    const column = (rect.width + gap) / (breakpoint === 'lg' ? 12 : 8);
    const row = (parseFloat(style.gridAutoRows) || ROW) * scale + gap;
    return { x: Math.floor((pointer.current.x - rect.left) / column), y: Math.floor((pointer.current.y - rect.top) / row) };
  };
  const shownLayout = drag?.order ?? layout;
  const dragged = drag ? HOME_WIDGETS[drag.id] : null;
  const DraggedIcon = dragged?.icon;

  // From the keyboard an arrow moves the widget one place, whatever its neighbors' sizes are.
  const arrowMoves: KeyboardCoordinateGetter = (event, { currentCoordinates }) => {
    const step = ARROW_STEP[event.code];
    if (!step) return undefined;
    event.preventDefault();
    setDrag(current => {
      if (!current) return current;
      const from = current.order.findIndex(w => w.type === current.id);
      const to = from + step;
      return to < 0 || to >= current.order.length ? current : { ...current, order: arrayMove(current.order, from, to) };
    });
    return currentCoordinates;
  };
  const sensors = useSensors(
    useSensor(PointerSensor, { activationConstraint: { distance: 6 } }),
    useSensor(KeyboardSensor, { coordinateGetter: arrowMoves }),
  );

  const onDragMove = ({ active, over, activatorEvent }: DragMoveEvent) => {
    if (!drag || activatorEvent instanceof KeyboardEvent) return;
    const fullSize = layout.find(w => w.type === drag.id)?.size;
    if (!fullSize) return;
    const show = (order: PlacedHomeWidget[]) => {
      const same = order.every((w, i) => w.type === drag.order[i].type && w.size.w === drag.order[i].size.w && w.size.h === drag.order[i].size.h);
      if (same) return;
      setDrag({ ...drag, order });
    };

    const at = pointer.current;
    const area = swappedIn.current;
    if (area && at && (at.x < area.left || at.x > area.left + area.width || at.y < area.top || at.y > area.top + area.height)) {
      swappedIn.current = null;
    }

    // Onto another widget: take its place, at full size again. This comes first, so a widget
    // under the pointer always moves out of the way.
    if (over && over.id !== active.id) {
      if (swappedIn.current) return;
      const from = drag.order.findIndex(w => w.type === active.id);
      const to = drag.order.findIndex(w => w.type === over.id);
      if (from < 0 || to < 0) return;
      swappedIn.current = { left: over.rect.left, top: over.rect.top, width: over.rect.width, height: over.rect.height };
      show(arrayMove(drag.order, from, to).map(w => (w.type === drag.id ? { ...w, size: { ...fullSize } } : w)));
      return;
    }

    // Into space that was empty when the drag began: shrink to fit it. Judged against the saved
    // layout, so passing over a neighbor on the way there cannot close the gap.
    const cell = pointerCell();
    const fitted = cell && breakpoint !== 'sm' ? fitIntoGap(layout, drag.id, fullSize, cell, breakpoint) : null;
    if (fitted) show(fitted);
  };
  const onDragEnd = () => {
    const finished = drag;
    setDrag(null);
    if (!finished) return;
    const changed = finished.order.some((w, i) => w.type !== layout[i]?.type || w.size.w !== layout[i].size.w || w.size.h !== layout[i].size.h);
    if (!changed) return;
    const previous = cloneHomeLayout(layout);
    onLayoutChange(finished.order);
    const before = layout.find(w => w.type === finished.id)?.size;
    const after = finished.order.find(w => w.type === finished.id)?.size;
    if (before && after && (before.w !== after.w || before.h !== after.h)) {
      notify(t('board.resizedToast', { name: t(HOME_WIDGETS[finished.id].titleKey), size: `${after.w}×${after.h}` }), () => onLayoutChange(previous));
    }
  };

  if (!layout.length) {
    return (
      <div className={`rounded-2xl border border-dashed px-6 py-14 text-center ${isDark ? 'border-slate-700 bg-slate-900/50' : 'border-slate-300 bg-slate-50'}`}>
        <LayoutGrid className={`mx-auto mb-3 h-8 w-8 ${isDark ? 'text-accent-500' : 'text-accent-600'}`} />
        <h2 className={`font-display text-xl font-semibold ${isDark ? 'text-white' : 'text-slate-900'}`}>{t('board.emptyTitle')}</h2>
        <p className={`mx-auto mt-1 max-w-lg text-sm ${isDark ? 'text-slate-400' : 'text-slate-500'}`}>{t('board.emptyBody')}</p>
        <div className="mt-5 flex flex-wrap justify-center gap-2">
          <button type="button" onClick={() => onUsePreset('tonight')} className={`inline-flex h-9 items-center rounded-xl bg-action px-3 text-sm font-semibold text-action-ink hover:bg-action-hover`}>{t('board.dashboards.tonight')}</button>
          <button type="button" onClick={() => onUsePreset('photo')} className={`inline-flex h-9 items-center rounded-xl border px-3 text-sm font-medium ${isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-600 hover:bg-slate-100'}`}>{t('board.dashboards.photo')}</button>
          <button type="button" onClick={onAdd} className={`inline-flex h-9 items-center gap-1 rounded-xl border px-3 text-sm font-medium ${isDark ? 'border-slate-700 text-slate-300 hover:bg-slate-800' : 'border-slate-300 text-slate-600 hover:bg-slate-100'}`}><Plus className="h-4 w-4" /> {t('board.add')}</button>
        </div>
      </div>
    );
  }

  return (
    <div>
      {editMode && (
        <p className="mb-3 text-xs text-slate-500">
          {t('board.count', { count: layout.length, max: HOME_MAX_WIDGETS })}
          <span className="mx-1.5">·</span>
          {breakpoint === 'sm' ? t('board.dragHintMobile') : t('board.dragHint')}
        </p>
      )}

      <DndContext
        sensors={sensors}
        collisionDetection={pointerWithin}
        measuring={{ droppable: { strategy: MeasuringStrategy.Always } }}
        onDragStart={({ active }) => { swappedIn.current = null; setDrag({ id: active.id as HomeWidgetType, order: cloneHomeLayout(layout) }); }}
        onDragMove={onDragMove}
        onDragEnd={onDragEnd}
        onDragCancel={() => setDrag(null)}
      >
        {/* No sorting strategy: the grid itself reflows to the dragged order. */}
        <SortableContext items={shownLayout.map(w => w.type)} strategy={() => null}>
          <div
            ref={gridRef}
            // Dense: a small widget moves up into a gap a wider one left behind.
            className={`home-board grid grid-flow-row-dense ${breakpoint === 'lg' ? 'grid-cols-12' : breakpoint === 'md' ? 'grid-cols-8' : 'grid-cols-1'}`}
            style={{ gridAutoRows: breakpoint === 'sm' ? 'auto' : `${ROW / 16}em`, gap: `${GAP / 16}em` }} // em, not rem: WebKit does not zoom rem tracks or gaps
          >
            {shownLayout.map(widget => (
              <WidgetCard
                key={widget.type}
                widget={widget}
                data={data}
                site={site}
                breakpoint={breakpoint}
                scale={scale}
                editMode={editMode}
                onRemove={onRemove}
                onMove={(type, delta) => {
                  const from = layout.findIndex(w => w.type === type);
                  const to = from + delta;
                  if (from < 0 || to < 0 || to >= layout.length) return;
                  onLayoutChange(arrayMove(cloneHomeLayout(layout), from, to));
                }}
                onResize={(type, size) => onLayoutChange(layout.map(w => w.type === type ? { ...w, size: { ...size } } : w))}
                onToggleEdit={onToggleEdit}
              />
            ))}
            {editMode && layout.length < HOME_MAX_WIDGETS && (
              <button type="button" onClick={onAdd} className={`${drag ? 'invisible' : ''} flex min-h-[72px] flex-col items-center justify-center gap-1 rounded-2xl border border-dashed text-xs ${isDark ? 'border-slate-700 text-slate-500 hover:border-accent-500 hover:text-slate-300' : 'border-slate-300 text-slate-400 hover:border-accent-500 hover:text-slate-600'}`} style={{ gridColumn: breakpoint === 'lg' ? 'span 3' : breakpoint === 'md' ? 'span 4' : '1 / -1' }}>
                <span className="grid h-6 w-6 place-items-center rounded-lg bg-accent-500/10 text-accent-400"><Plus className="h-4 w-4" /></span>
                <span className="font-medium">{t('board.add')}</span>
                <span>{t('board.slotsLeft', { count: HOME_MAX_WIDGETS - layout.length })}</span>
              </button>
            )}
          </div>
        </SortableContext>
        {/* Outside the zoomed board, so it tracks the pointer; a small chip, so it never hides where it will land. */}
        {createPortal(
          <DragOverlay modifiers={[chipAtPointer]} dropAnimation={null} style={{ width: 'auto', height: 'auto' }}>
            {dragged && DraggedIcon ? (
              <div className={`inline-flex h-12 cursor-grabbing items-center gap-2 whitespace-nowrap rounded-xl border border-accent-500 px-4 text-sm font-semibold shadow-2xl ${isDark ? 'bg-slate-900 text-slate-100' : 'bg-white text-slate-800'}`} data-drag-chip>
                <DraggedIcon className="h-4 w-4 text-slate-400" aria-hidden="true" />
                {t(dragged.titleKey)}
              </div>
            ) : null}
          </DragOverlay>,
          document.body,
        )}
      </DndContext>
    </div>
  );
}
