import { useLayoutEffect, useRef, useState } from 'react';
import { Tip } from '../ui/Tip';
import { Minus, Plus } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ImageEdit, Recipe } from '../../lib/api/imageEdits';
import { BlobImage } from './BlobImage';
import { regionAt, type Spot } from './region';
import { toolWork, type Before, type Holding } from './compare';
import { useSharpTile } from './useSharpTile';

/** Screen pixels for each of the picture's: from a wide look, for a large object, to single pixels. */
const LEVELS = [0.25, 0.5, 1, 2, 4];
/** How much more than shows is fetched across, so a drag moves at once. */
const AROUND = 3;
/** How far an arrow key moves, as a share of what shows. */
const KEY_STEP = 0.2;

interface Props {
  edit: ImageEdit;
  recipe: Recipe;
  /** Whether the processed picture may start GraXpert or StarNet. */
  startTools: boolean;
  original: Before;
  without: Before | null;
  holding: Holding;
  focus: Spot;
  onFocus: (focus: Spot) => void;
  /** How far the magnifier is zoomed, where 1 is one pixel for one. */
  level: number;
  onLevel: (level: number) => void;
}

/** One spot of the finished picture up close, to judge grain and stars by. */
export function Loupe({ edit, recipe, startTools, original, without, holding, focus, onFocus, level, onLevel }: Props) {
  const { t } = useTranslation('projects');
  const drag = useRef<{ x: number; y: number; from: Spot } | null>(null);
  // The square is as large as the room the panel has left for it.
  const square = useRef<HTMLDivElement>(null);
  const [side, setSide] = useState(256);
  useLayoutEffect(() => {
    const el = square.current;
    if (!el || typeof ResizeObserver !== 'function') return;
    const watch = new ResizeObserver(() => { if (el.clientWidth) setSide(el.clientWidth); });
    watch.observe(el);
    return () => watch.disconnect();
  }, []);
  const width = edit.width * (1 - (recipe.crop?.left ?? 0) - (recipe.crop?.right ?? 0));
  const height = edit.height * (1 - (recipe.crop?.top ?? 0) - (recipe.crop?.bottom ?? 0));
  const view = regionAt(focus, side / level, side / level, width, height);
  const center = { x: view.x + view.width / 2, y: view.y + view.height / 2 };

  // What is fetched is centered on a grid as coarse as the view, so it only changes now and then during a drag.
  const snapped = { x: Math.round(center.x / view.width) * view.width, y: Math.round(center.y / view.height) * view.height };
  const tile = regionAt(snapped, (AROUND * side) / level, (AROUND * side) / level, width, height);
  const size = Math.round(Math.min(2400, Math.max(200, AROUND * side * 2)));
  const after = useSharpTile(edit.imageId, recipe, tile, size, startTools, true);
  const plain = useSharpTile(edit.imageId, original.recipe, tile, size, false, true);
  const lackingRecipe = without?.recipe ?? recipe;
  const lacking = useSharpTile(edit.imageId, lackingRecipe, without ? tile : undefined, size, startTools && toolWork(lackingRecipe) === toolWork(recipe), true);
  const held = holding === 'step' ? without : holding === 'original' ? original : null;
  const spot = holding === 'step' && without ? lacking : holding === 'original' ? plain : after;

  /** Moves to a new middle, held where the view still lies on the picture. */
  const moveTo = (x: number, y: number) => onFocus({
    x: Math.min(1 - view.width / 2, Math.max(view.width / 2, x)),
    y: Math.min(1 - view.height / 2, Math.max(view.height / 2, y)),
  });
  const key = (e: React.KeyboardEvent) => {
    const step: Record<string, [number, number]> = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
    const by = step[e.key];
    if (!by) return;
    e.preventDefault();
    moveTo(center.x + by[0] * KEY_STEP * view.width, center.y + by[1] * KEY_STEP * view.height);
  };

  const at = LEVELS.indexOf(level);
  const step = (label: string, Icon: typeof Plus, to: number | undefined) => (
    <Tip text={label} describe={false} className="inline-flex">
      <button type="button" aria-label={label} disabled={to === undefined} onClick={() => to !== undefined && onLevel(to)}
        className="flex h-7 w-7 items-center justify-center rounded-full hover:bg-on-dark/15 focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 disabled:opacity-40">
        <Icon className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </Tip>
  );
  return (
    <figure className="flex max-w-64 flex-col gap-1 lg:min-h-40 lg:flex-1">
      <div className="lg:min-h-0 lg:flex-1 lg:[container-type:size]">
        <div ref={square} className="relative aspect-square w-full overflow-hidden rounded-xl bg-slate-950 lg:w-[min(100cqw,100cqh)]">
          <div
            tabIndex={0}
            role="application"
            aria-label={t('edit.loupeAlt')}
            className="absolute inset-0 cursor-grab touch-none select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-500 active:cursor-grabbing"
            onKeyDown={key}
            onPointerDown={e => { drag.current = { x: e.clientX, y: e.clientY, from: center }; e.currentTarget.setPointerCapture?.(e.pointerId); }}
            onPointerMove={e => {
              const held = drag.current;
              if (!held) return;
              moveTo(held.from.x - (e.clientX - held.x) / (width * level), held.from.y - (e.clientY - held.y) / (height * level));
            }}
            onPointerUp={() => { drag.current = null; }}
            onPointerCancel={() => { drag.current = null; }}
          >
            {spot && (
              <BlobImage blob={spot.blob} alt="" className="pointer-events-none absolute max-w-none"
                style={{
                  left: `${((spot.region.x - view.x) / view.width) * 100}%`,
                  top: `${((spot.region.y - view.y) / view.height) * 100}%`,
                  width: `${(spot.region.width / view.width) * 100}%`,
                  height: `${(spot.region.height / view.height) * 100}%`,
                  // Past one for one the pixels are kept square, not smoothed.
                  imageRendering: level > 1 ? 'pixelated' : undefined,
                }} />
            )}
          </div>
          <span className={`pointer-events-none absolute left-1.5 top-1.5 rounded-full bg-black/70 px-2 py-0.5 text-[11px] font-medium text-on-dark ${held ? '' : 'invisible'}`}>{held?.label}</span>
          <div role="group" aria-label={t('edit.loupeZoom')} className="absolute bottom-1.5 right-1.5 flex items-center rounded-full bg-black/70 text-on-dark">
            {step(t('edit.loupeOut'), Minus, LEVELS[at - 1])}
            <output className="w-11 text-center text-[11px] tabular-nums">{level * 100}%</output>
            {step(t('edit.loupeIn'), Plus, LEVELS[at + 1])}
          </div>
        </div>
      </div>
      <figcaption className="text-[11px] text-slate-500">{t('edit.loupe')}</figcaption>
    </figure>
  );
}
