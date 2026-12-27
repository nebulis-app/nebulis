import { useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { ImageEdit, Recipe, Region } from '../../lib/api/imageEdits';
import type { CropBox } from '../../lib/cropBox';
import { visiblePart } from '../../lib/zoom';
import { BlobImage } from './BlobImage';
import { CropOverlay } from './CropOverlay';
import { clamp, type Spot } from './region';
import { toolWork, untouched, type Before, type Holding } from './compare';
import { usePreview } from './usePreview';
import { useSettled } from './useSettled';
import { useSharpTile } from './useSharpTile';
import type { Zoomer } from './useZoom';

export type View = 'compare' | 'fit';

/** How far an arrow key moves a zoomed picture, and how much plus and minus zoom. */
const PAN = 80;
const STEP = 1.5;
/** How near the compare line a press on a zoomed picture must be to move the line rather than the picture. */
const REACH = 24;

interface Props {
  edit: ImageEdit;
  recipe: Recipe;
  preview: ReturnType<typeof usePreview>;
  /** Whether the processed picture may start GraXpert or StarNet. */
  startTools: boolean;
  view: View;
  zoomer: Zoomer;
  original: Before;
  /** The picture without the current step, or null when that step changes nothing. */
  without: Before | null;
  /** Show one of the two alone, in place of the processed one. */
  holding: Holding;
  /** The spot the loupe looks at. */
  onFocus: (focus: Spot) => void;
  /** Set while the crop is being drawn: the whole picture shows with the box over it. */
  crop: { box: CropBox | null; onChange: (box: CropBox | null) => void } | null;
}

/** One version of the picture: all of it, and over that the sharp part when zoomed. */
function Layer({ blob, tile, alt, clip, hidden }: { blob: Blob | null; tile: { blob: Blob; region: Region } | null; alt: string; clip?: string; hidden?: boolean }) {
  return (
    <div className={`absolute inset-0 ${hidden ? 'invisible' : ''}`} style={{ clipPath: clip }}>
      <BlobImage blob={blob} alt={alt} className="absolute inset-0 h-full w-full" />
      {tile && (
        <BlobImage blob={tile.blob} alt="" className="absolute max-w-none"
          style={{ left: `${tile.region.x * 100}%`, top: `${tile.region.y * 100}%`, width: `${tile.region.width * 100}%`, height: `${tile.region.height * 100}%` }} />
      )}
    </div>
  );
}

export function Canvas({ edit, recipe, preview, startTools, view, zoomer, original, without, holding, onFocus, crop }: Props) {
  const { t } = useTranslation('projects');
  const [split, setSplit] = useState(50);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const held = useRef<{ does: 'split' | 'pan' | 'tap'; x: number; y: number; moved: boolean } | null>(null);
  const { attach, zoom, frame } = zoomer;
  const zoomed = zoom.scale > 1;
  const comparing = !crop && view === 'compare';
  const shownCrop = crop ? null : recipe.crop;

  // The part on screen, in shares of the picture and in pixels of the stage.
  const part = visiblePart(zoom, frame);
  const left = (frame.width - frame.boxWidth * zoom.scale) / 2 + zoom.x, top = (frame.height - frame.boxHeight * zoom.scale) / 2 + zoom.y;
  const seen = {
    left: left + part.x * frame.boxWidth * zoom.scale, top: top + part.y * frame.boxHeight * zoom.scale,
    width: part.width * frame.boxWidth * zoom.scale, height: part.height * frame.boxHeight * zoom.scale,
  };

  // Asked for once the zoom rests, at the screen's own resolution.
  const rested = useSettled(zoom, 200);
  const near = visiblePart(rested, frame);
  const round = (v: number) => Math.round(v * 10_000) / 10_000;
  const region = !crop && zoomed && rested.scale > 1
    ? { x: round(near.x), y: round(near.y), width: Math.max(0.01, round(near.width)), height: Math.max(0.01, round(near.height)) } : undefined;
  const size = Math.round(Math.min(2400, Math.max(200, Math.max(near.width * frame.boxWidth, near.height * frame.boxHeight) * rested.scale * (window.devicePixelRatio || 1))));

  // Both drawn ahead of time, so holding a button shows its picture at once.
  const plainRecipe = crop ? untouched(edit, shownCrop) : original.recipe;
  const lackingRecipe = without?.recipe ?? recipe;
  // A comparison never starts a tool of its own; it may only wait with the processed picture for the same result.
  const lackingStarts = startTools && toolWork(lackingRecipe) === toolWork(recipe);
  const plain = usePreview(edit.imageId, plainRecipe, 1400, { startTools: false });
  const lacking = usePreview(edit.imageId, lackingRecipe, 1400, { enabled: !!without, startTools: lackingStarts });
  const sharp = useSharpTile(edit.imageId, recipe, region, size, startTools);
  const sharpPlain = useSharpTile(edit.imageId, plainRecipe, region, size, false);
  const sharpLacking = useSharpTile(edit.imageId, lackingRecipe, without ? region : undefined, size, lackingStarts);
  const shownAlone = holding === 'step' ? without : holding === 'original' ? original : null;

  const main = crop ? plain : preview;
  const waiting = preview.waiting || main.waiting;
  const waitingFor = preview.waitingFor ?? main.waitingFor;
  const fetching = main.fetching || (comparing && plain.fetching) || (holding === 'original' && plain.fetching) || (holding === 'step' && lacking.fetching);
  const error = main.error ?? preview.error;

  /** The compare line, as a share of the picture: it stays on screen however far in the picture is. */
  const line = part.x + (split / 100) * part.width;
  const moveSplit = (px: number) => setSplit(clamp((px + frame.width / 2 - seen.left) / seen.width, 1) * 100);
  const aim = (px: number, py: number) => onFocus({
    x: clamp((px - zoom.x) / (frame.boxWidth * zoom.scale) + 0.5, 1),
    y: clamp((py - zoom.y) / (frame.boxHeight * zoom.scale) + 0.5, 1),
  });

  const down = (e: React.PointerEvent) => {
    // The range input and the crop box take their own presses.
    if (crop || e.button > 0) return;
    fingers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    zoomer.touch(e.pointerType === 'touch');
    e.currentTarget.setPointerCapture?.(e.pointerId);
    const { px } = zoomer.from(e.clientX, e.clientY);
    const onLine = Math.abs(px + frame.width / 2 - (seen.left + (split / 100) * seen.width)) <= REACH;
    const does = comparing && (!zoomed || onLine) ? 'split' : zoomed ? 'pan' : 'tap';
    held.current = { does, x: e.clientX, y: e.clientY, moved: fingers.current.size > 1 };
    if (does === 'split' && fingers.current.size === 1 && !zoomed) moveSplit(px);
  };
  const move = (e: React.PointerEvent) => {
    const last = fingers.current.get(e.pointerId);
    const hold = held.current;
    if (!last || !hold) return;
    const now = { x: e.clientX, y: e.clientY };
    const other = [...fingers.current].find(([id]) => id !== e.pointerId)?.[1];
    fingers.current.set(e.pointerId, now);
    hold.moved ||= Math.hypot(now.x - hold.x, now.y - hold.y) > 4;
    if (other) {
      // Two fingers: the spread zooms around the point between them, and that point moving moves the picture.
      const spread = (p: { x: number; y: number }) => Math.hypot(p.x - other.x, p.y - other.y) || 1;
      const { px, py } = zoomer.from((now.x + other.x) / 2, (now.y + other.y) / 2);
      zoomer.pan((now.x - last.x) / 2, (now.y - last.y) / 2);
      zoomer.by(spread(now) / spread(last), px, py);
    } else if (hold.does === 'split') moveSplit(zoomer.from(now.x, now.y).px);
    else if (hold.does === 'pan') zoomer.pan(now.x - last.x, now.y - last.y);
  };
  const up = (e: React.PointerEvent) => {
    if (!fingers.current.delete(e.pointerId)) return;
    const hold = held.current;
    if (fingers.current.size) { if (hold) hold.does = zoomed ? 'pan' : 'tap'; return; }
    held.current = null;
    zoomer.touch(false);
    if (hold && !hold.moved && hold.does !== 'split' && e.type === 'pointerup') {
      const { px, py } = zoomer.from(e.clientX, e.clientY);
      aim(px, py);
    }
  };
  const key = (e: React.KeyboardEvent) => {
    if (crop || e.target !== e.currentTarget || e.metaKey || e.ctrlKey) return;
    const pans: Record<string, [number, number]> = { ArrowLeft: [PAN, 0], ArrowRight: [-PAN, 0], ArrowUp: [0, PAN], ArrowDown: [0, -PAN] };
    const acts: Record<string, () => void> = { '+': () => zoomer.by(STEP), '=': () => zoomer.by(STEP), '-': () => zoomer.by(1 / STEP), 0: zoomer.fit, Enter: () => aim(0, 0) };
    const move = pans[e.key];
    const act = move ? () => zoomer.pan(...move) : acts[e.key];
    if (act) { e.preventDefault(); act(); }
  };

  return (
    <div className="relative flex h-[62vh] min-h-96 flex-col overflow-hidden bg-slate-950 p-3 lg:h-auto lg:min-h-0 lg:flex-1">
      <div
        ref={attach}
        tabIndex={crop ? -1 : 0}
        role={crop ? undefined : 'application'}
        aria-label={crop ? undefined : t('edit.stageLabel')}
        className={`relative flex min-h-0 flex-1 select-none items-center justify-center focus:outline-none focus-visible:ring-2 focus-visible:ring-accent-500 ${
          crop ? '' : `overflow-hidden ${zoomed ? 'cursor-grab touch-none active:cursor-grabbing' : comparing ? 'cursor-ew-resize touch-pan-y' : 'cursor-crosshair touch-pan-y'}`
        }`}
        onPointerDown={down}
        onPointerMove={move}
        onPointerUp={up}
        onPointerCancel={up}
        onDoubleClick={e => {
          if (crop) return;
          const { px, py } = zoomer.from(e.clientX, e.clientY);
          if (zoomed) zoomer.fit(); else zoomer.full(px, py);
        }}
        onKeyDown={key}
      >
        <div className="relative shrink-0" style={{ width: frame.boxWidth, height: frame.boxHeight, transform: `translate(${zoom.x}px, ${zoom.y}px) scale(${zoom.scale})` }}>
          {crop ? (
            <>
              <BlobImage blob={plain.blob} alt={t('edit.previewAlt', { name: edit.objectName })} className="absolute inset-0 h-full w-full" />
              <CropOverlay box={crop.box} onChange={crop.onChange} label={t('edit.cropArea')} />
            </>
          ) : (
            <>
              <Layer blob={plain.blob} tile={sharpPlain} alt={original.alt} hidden={shownAlone ? holding !== 'original' : !comparing} />
              {without && <Layer blob={lacking.blob} tile={sharpLacking} alt={without.alt} hidden={holding !== 'step'} />}
              <Layer blob={preview.blob} tile={sharp} alt={t('edit.previewAlt', { name: edit.objectName })} hidden={!!shownAlone} clip={comparing && !shownAlone ? `inset(0 ${(1 - line) * 100}% 0 0)` : undefined} />
            </>
          )}
        </div>
        {comparing && !shownAlone && (
          // Over the picture but not zoomed with it, so the line and its labels keep their size.
          <div className="pointer-events-none absolute" style={seen}>
            <span className="absolute inset-y-0 w-0.5 bg-accent-500" style={{ left: `${split}%` }} />
            <input type="range" min={0} max={100} value={split} onChange={e => setSplit(Number(e.target.value))} aria-label={t('edit.compareLabel')}
              className="peer absolute inset-0 h-full w-full opacity-0" />
            <span className="absolute top-1/2 h-8 w-8 -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-accent-500 bg-black/60 peer-focus-visible:ring-2 peer-focus-visible:ring-on-dark" style={{ left: `${split}%` }} />
            <span className="absolute bottom-2 left-2 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium text-on-dark">{t('edit.processed')}</span>
            <span className="absolute bottom-2 right-2 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium text-on-dark">{original.label}</span>
          </div>
        )}
        {shownAlone && !crop && (
          <span className="pointer-events-none absolute bottom-2 left-1/2 -translate-x-1/2 rounded-full bg-black/70 px-2.5 py-0.5 text-[11px] font-medium text-on-dark">{shownAlone.label}</span>
        )}
      </div>

      {error && <p role="alert" className="absolute inset-x-3 bottom-3 rounded-xl bg-black/90 p-3 text-sm text-red-400">{t('edit.previewFailed')} {error}</p>}
      {(fetching || waiting) && (
        <p role="status" className="absolute right-3 top-3 flex items-center gap-2 rounded-full bg-black/80 px-3 py-1.5 text-xs text-on-dark">
          <Loader2 className="h-4 w-4 animate-spin text-accent-500" aria-hidden="true" />
          {waitingFor ? t('edit.waitingTool', { tool: waitingFor }) : t('edit.working')}
        </p>
      )}
    </div>
  );
}
