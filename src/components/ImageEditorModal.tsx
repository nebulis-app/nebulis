import { useRef, useState, useEffect, useLayoutEffect, useCallback, useId } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import {
  X, Type, Crop, SlidersHorizontal,
  AlignLeft, AlignCenter, AlignRight,
  Check, RotateCcw, RotateCw, Save, Trash2, Loader2, Pencil,
  FlipHorizontal2, FlipVertical2, Plus, Wand2, Eye, Crosshair, Stamp,
} from 'lucide-react';
import { computeAutoAdjust } from '../lib/autoAdjust';
import { uploadProcessedImage, uploadObjectProcessedImage, uploadLibraryFile, overwriteProcessedImage, editImageOnServer, fetchEditorPreview, type GeometryEdit } from '../lib/api/library';
import { applyPixelAdjustments, type Adjustments } from '../lib/imageAdjust';
import {
  drawMarks, hitTestMark, newMark, MARK_COLORS, MARK_SIZE_MIN, MARK_SIZE_MAX, type EditMark, type MarkStyle,
} from '../lib/editMarks';
import { editSourceFromUrl, type EditSource } from '../lib/imageEditSource';
import { ApiRequestError } from '../lib/api/client';
import { getWatermarkPresets, saveWatermarkPresets, type WatermarkPreset } from '../lib/api/auth';
import { BodyScrollLock } from './ui/BodyScrollLock';
import { LB_CLOSE_BTN } from './lightbox/chrome';
import {
  snapshotViewer, fitBox, flipFrom, prefersReducedMotion, HANDOFF_MS, HANDOFF_EASE, type Box,
} from '../lib/editorHandoff';
import {
  layerToPreset, presetToTextBlock, findPresetByName, normalizePresetName, presetNameKey,
  MAX_WATERMARK_PRESETS, MAX_WATERMARK_NAME,
} from '../lib/watermarkPresets';
import { Select } from './ui/Select';

// ─── Types ────────────────────────────────────────────────────────────────────

interface TextLayer {
  id: string;
  text: string;      // may contain '\n' for multiple lines
  x: number;        // 0–1 fraction of canvas width  (anchor = left-edge or center or right-edge of first line baseline)
  y: number;        // 0–1 fraction of canvas height (baseline of first line)
  fontSize: number; // px at display canvas size
  fontFamily: string;
  color: string;
  bold: boolean;
  italic: boolean;
  opacity: number;
  align: 'left' | 'center' | 'right';
  angle: number;    // degrees (–90…+90)
  /** Set when the block came from a saved watermark, so it can be updated or replaced instead of duplicated. */
  sourcePresetId?: string;
}

interface CropRect {
  x1: number; y1: number; // 0–1 fractions
  x2: number; y2: number;
}

type CropHandle = 'new' | 'move' | 'nw' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w';

/** Clockwise rotation applied to the image, in degrees. */
const ROTATIONS = [0, 90, 180, 270] as const;
type Rotation = typeof ROTATIONS[number];

/** Next quarter-turn in the cycle; indexing the canonical tuple keeps the
 *  result a `Rotation` without asserting modular arithmetic into the union. */
function nextRotation(prev: Rotation, deltaDeg: 90 | -90): Rotation {
  const step = deltaDeg === 90 ? 1 : ROTATIONS.length - 1;
  return ROTATIONS[(ROTATIONS.indexOf(prev) + step) % ROTATIONS.length];
}

type Tool = 'text' | 'adjust' | 'marks';

/**
 * Identifies the exact file being edited so "Save" can overwrite it in place.
 * When absent, only "Save as new version" is offered.
 */
export type OverwriteTarget =
  | { kind: 'processed'; id: string }
  | { kind: 'telescope'; path: string };

interface Props {
  imageUrl: string;
  imageName: string;
  objectId: string;
  /** The night the picture belongs to. Null for one that belongs to no single night (opened from an object page):
   *  "Save as new" then adds a processed image to the object itself. */
  date: string | null;
  /** Where the saved result lands: 'telescope' → library folder, 'processed' → processed images. */
  sourceKind: 'telescope' | 'processed';
  /** When set, enables a "Save" button that overwrites this file in place. */
  overwriteTarget?: OverwriteTarget;
  onClose: () => void;
  onSaved: () => void;
}

// ─── Constants ────────────────────────────────────────────────────────────────

const FONTS = [
  { labelKey: 'imageEditorModal.fonts.sansSerif', value: 'Arial, sans-serif' },
  { labelKey: 'imageEditorModal.fonts.serif',      value: 'Georgia, serif' },
  { labelKey: 'imageEditorModal.fonts.monospace',  value: "'Courier New', monospace" },
  { labelKey: 'imageEditorModal.fonts.impact',     value: 'Impact, fantasy' },
];

const LINE_HEIGHT_RATIO = 1.35;
const HANDLE_SIZE = 8; // px for crop handle squares

// ─── Pure helpers ─────────────────────────────────────────────────────────────

function clamp(v: number, lo = 0, hi = 1) { return Math.max(lo, Math.min(hi, v)); }

/** The theme's accent, read from the CSS variable, for what is drawn on the canvas (it cannot take a class). Amber in Dark, violet
 *  in Space, red in Night. */
function accentStroke(): string {
  return getComputedStyle(document.documentElement).getPropertyValue('--color-accent-400').trim() || '#fbbf24';
}

/** One label style for every field and section in the editor's panel, and one for the hints under them: the design
 *  reference's micro-label (small, uppercase, tracked, muted) and a quiet 11px sentence. */
const FIELD_LABEL = 'text-[0.6875rem] font-medium uppercase tracking-[0.12em] text-slate-500';
const HINT = 'text-[0.6875rem] leading-snug text-slate-500';
/** A value shown beside a label (a slider's number): not set in label capitals. */
const FIELD_VALUE = 'normal-case tracking-normal tabular-nums';

/**
 * Map a normalized crop rect expressed in the ROTATED (on-screen) image space
 * back to the original image's normalized space, so it can be used as a
 * `drawImage` source rectangle. The crop tool always works in the space the
 * user sees, which is the rotated one.
 */
function cropToSourceRect(crop: CropRect, rotation: Rotation): CropRect {
  const { x1, y1, x2, y2 } = crop;
  switch (rotation) {
    case 90:  return { x1: y1,     y1: 1 - x2, x2: y2,     y2: 1 - x1 };
    case 180: return { x1: 1 - x2, y1: 1 - y2, x2: 1 - x1, y2: 1 - y1 };
    case 270: return { x1: 1 - y2, y1: x1,     x2: 1 - y1, y2: x2 };
    default:  return { x1, y1, x2, y2 };
  }
}

/**
 * Set up `ctx` so a subsequent `drawImage` into a `destW`×`destH` rect lands
 * on `canvasW`×`canvasH` rotated clockwise by `rotation` and optionally
 * flipped. Returns the dest rect to draw into (swapped for 90°/270°). The
 * caller is responsible for `ctx.save()` / `ctx.restore()`.
 */
function applyImageTransform(
  ctx: CanvasRenderingContext2D,
  canvasW: number,
  canvasH: number,
  rotation: Rotation,
  flipH: boolean,
  flipV: boolean,
): { destW: number; destH: number } {
  if (rotation === 90)  { ctx.translate(canvasW, 0);       ctx.rotate(Math.PI / 2); }
  else if (rotation === 180) { ctx.translate(canvasW, canvasH); ctx.rotate(Math.PI); }
  else if (rotation === 270) { ctx.translate(0, canvasH);       ctx.rotate(-Math.PI / 2); }

  const rot90 = rotation === 90 || rotation === 270;
  const destW = rot90 ? canvasH : canvasW;
  const destH = rot90 ? canvasW : canvasH;

  if (flipH || flipV) {
    ctx.translate(flipH ? destW : 0, flipV ? destH : 0);
    ctx.scale(flipH ? -1 : 1, flipV ? -1 : 1);
  }
  return { destW, destH };
}

/** Rows of the export canvas adjusted at a time, so a huge stack never needs a whole-frame pixel copy. */
const EXPORT_STRIP_ROWS = 256;

// Pixel coords from a mouse event relative to the canvas element
function eventToCanvasPx(
  canvas: HTMLCanvasElement, e: { clientX: number; clientY: number },
): { x: number; y: number } {
  const r = canvas.getBoundingClientRect();
  const scaleX = canvas.width  / r.width;
  const scaleY = canvas.height / r.height;
  return { x: (e.clientX - r.left) * scaleX, y: (e.clientY - r.top) * scaleY };
}

/**
 * A -100…+100 slider that only tells the editor about its value once the user lets go. Redrawing the preview applies
 * the adjustment to every pixel, which is far too slow to do on each tick of a drag, so while dragging the number
 * follows the thumb and the picture stays put. A click on the track, a key press and a change that arrives without any
 * pointer or key (assistive tech) commit straight away.
 */
function AdjustSlider({ label, value, onCommit }: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
}) {
  const [draft, setDraft] = useState<number | null>(null);
  const holding = useRef(false);
  const id = useId();
  const shown = draft ?? value;

  const commit = (v: number) => {
    holding.current = false;
    setDraft(null);
    if (v !== value) onCommit(v);
  };

  return (
    <div>
      <label htmlFor={id} className={`flex justify-between items-baseline mb-1 ${FIELD_LABEL}`}>
        <span>{label}</span>
        <span className={`${FIELD_VALUE} ${shown !== 0 ? 'text-slate-200' : 'text-slate-500'}`}>
          {shown > 0 ? `+${shown}` : shown}
        </span>
      </label>
      <input id={id} type="range" min={-100} max={100} value={shown}
        onPointerDown={() => { holding.current = true; }}
        onKeyDown={() => { holding.current = true; }}
        onChange={e => {
          const v = +e.target.value;
          if (holding.current) setDraft(v); else commit(v);
        }}
        onPointerUp={e => commit(+e.currentTarget.value)}
        onPointerCancel={e => commit(+e.currentTarget.value)}
        onKeyUp={e => commit(+e.currentTarget.value)}
        onBlur={e => { if (draft !== null) commit(+e.currentTarget.value); }}
        className="nebulis-range"
        style={rangeStyle(shown, -100, 100, true)}
      />
    </div>
  );
}

/**
 * Fill for a `nebulis-range` slider. A slider that goes both ways (brightness) fills from its middle, so at 0
 * it reads as untouched instead of half full; a one-way slider (opacity) fills from the left.
 */
function rangeStyle(value: number, min: number, max: number, centered: boolean): React.CSSProperties {
  const at = ((value - min) / (max - min)) * 100;
  const lo = centered ? Math.min(50, at) : 0;
  const hi = centered ? Math.max(50, at) : at;
  return { '--range-lo': `${lo}%`, '--range-hi': `${hi}%` } as React.CSSProperties;
}

/** Draws the text layers at export size. Layer sizes are in pixels at the display canvas, so they scale with the output. */
function drawTextLayersForExport(
  ctx: CanvasRenderingContext2D, layers: TextLayer[], outW: number, outH: number, displayW: number, displayH: number,
): void {
  const scale = Math.min(outW / displayW, outH / displayH);
  layers.forEach(layer => {
    const lines      = layer.text.split('\n');
    const fontPx     = layer.fontSize * scale;
    const lineHeight = fontPx * LINE_HEIGHT_RATIO;

    ctx.save();
    ctx.globalAlpha  = layer.opacity / 100;
    ctx.font         = `${layer.italic ? 'italic ' : ''}${layer.bold ? 'bold ' : ''}${fontPx}px ${layer.fontFamily}`;
    ctx.fillStyle    = layer.color;
    ctx.textAlign    = layer.align;
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor  = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur   = 6 * scale;
    ctx.shadowOffsetX = scale;
    ctx.shadowOffsetY = scale;

    ctx.translate(layer.x * outW, layer.y * outH);
    ctx.rotate(layer.angle * Math.PI / 180);
    lines.forEach((line, i) => ctx.fillText(line, 0, i * lineHeight));
    ctx.restore();
  });
}

/** Longest side and total pixels of the text overlay sent to the server, which scales it to the picture. */
const OVERLAY_MAX_SIDE = 4096;
const OVERLAY_MAX_PIXELS = 4_000_000;

// ─── Component ────────────────────────────────────────────────────────────────

export function ImageEditorModal({ imageUrl, imageName, objectId, date, sourceKind, overwriteTarget, onClose, onSaved }: Props) {
  const { t } = useTranslation('library');
  const canvasRef    = useRef<HTMLCanvasElement>(null);
  const containerRef = useRef<HTMLDivElement>(null);
  const imgRef       = useRef<HTMLImageElement | null>(null);
  const rootRef      = useRef<HTMLDivElement | null>(null);
  const panelRef     = useRef<HTMLDivElement | null>(null);

  // Image loading
  const [imgLoaded, setImgLoaded] = useState(false);
  const [imgError,  setImgError]  = useState(false);

  // Active tool
  const [activeTool, setActiveTool] = useState<Tool>('adjust');
  // Crop is a mode of the Adjust tab: while on, the canvas draws and drags the crop box instead of selecting text.
  const [cropping, setCropping] = useState(false);
  const cropMode = activeTool === 'adjust' && cropping;

  // Text layers
  const [textLayers, setTextLayers] = useState<TextLayer[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  // Ref used in the sidebar→layer sync effect so selectedId isn't a dep
  // (we push style changes into the selected layer, not the other way around).
  const selectedIdRef = useRef(selectedId);
  selectedIdRef.current = selectedId;

  // Sidebar text settings
  const [tText,    setTText]    = useState('');
  const [tSize,    setTSize]    = useState(36);
  const [tFont,    setTFont]    = useState(FONTS[0].value);
  const [tColor,   setTColor]   = useState('#ffffff');
  const [tBold,    setTBold]    = useState(false);
  const [tItalic,  setTItalic]  = useState(false);
  const [tOpacity, setTOpacity] = useState(100);
  const [tAlign,   setTAlign]   = useState<'left' | 'center' | 'right'>('left');
  const [tAngle,   setTAngle]   = useState(0);

  // Crop
  const [cropDraft,   setCropDraft]   = useState<CropRect | null>(null);
  const [appliedCrop, setAppliedCrop] = useState<CropRect | null>(null);
  const cropHandleRef = useRef<CropHandle>('new');
  const cropDragStartRef = useRef<{ mouseX: number; mouseY: number; crop: CropRect } | null>(null);

  // Adjustments
  const [adj, setAdj] = useState<Adjustments>({ brightness: 0, contrast: 0, saturation: 0 });
  // While held, the preview shows the picture without the Adjust sliders, to judge what they did.
  const [comparing, setComparing] = useState(false);
  const [flipH, setFlipH] = useState(false);
  const [flipV, setFlipV] = useState(false);
  const [rotation, setRotation] = useState<Rotation>(0);

  // Marks: pointers with a label, placed on the picture. Drawn under the text, like the Mac editor.
  const [marks, setMarks] = useState<EditMark[]>([]);
  const [selectedMarkId, setSelectedMarkId] = useState<string | null>(null);
  const selectedMark = marks.find(m => m.id === selectedMarkId) ?? null;
  const markDrag = useRef<{ id: string; dx: number; dy: number } | null>(null);

  // Text drag
  const isDragging   = useRef(false);
  const dragId       = useRef<string | null>(null);
  const dragOffset   = useRef({ dx: 0, dy: 0 });

  // Save
  const [savingMode, setSavingMode] = useState<'new' | 'overwrite' | null>(null);
  const saving = savingMode !== null;
  // Blank by design: a Save keeps the picture's own name, and a copy falls back to the
  // source's stem server-side. The "(edited)" default this replaced named a duplicate
  // nobody wanted.
  const defaultSaveTitle = '';
  const [saveTitle, setSaveTitle] = useState(defaultSaveTitle);
  const [saveError, setSaveError] = useState('');
  /** The server said the file is in a linked folder, which Nebulis did not make: ask before replacing it in place. */
  const [askLinkedReplace, setAskLinkedReplace] = useState(false);
  // Reset the (user-editable) save title if the image being edited changes.
  // Render-phase adjustment instead of an effect, so no extra render.
  const [titleSeed, setTitleSeed] = useState(imageName);
  if (imageName !== titleSeed) {
    setTitleSeed(imageName);
    setSaveTitle(defaultSaveTitle);
  }

  // Watermark presets. Local `presetsOverride` carries an optimistic edit
  // (add/delete) until it either fails (revert) or succeeds (cleared, so the
  // next render reads the freshly-invalidated query — no useEffect syncing
  // query data into local state, and no unconfirmed write can outlive its
  // mutation the way a cache-hack setQueryData could).
  const queryClient = useQueryClient();
  const {
    data: serverPresets = [],
    isLoading: presetsLoading,
    isError: presetsQueryError,
  } = useQuery({
    queryKey: ['watermark-presets'],
    queryFn: getWatermarkPresets,
    staleTime: 5 * 60_000,
  });
  const [presetsOverride, setPresetsOverride] = useState<WatermarkPreset[] | null>(null);
  const presets = presetsOverride ?? serverPresets;
  const [savePresetName, setSavePresetName] = useState('');
  const [showSavePreset, setShowSavePreset] = useState(false);
  const [presetError, setPresetError] = useState('');
  const [presetBusy, setPresetBusy] = useState(false);
  /** Synchronous re-entry guard: two clicks in one tick both see `presetBusy === false`. */
  const presetBusyRef = useRef(false);
  /** Saving over an existing name asks before replacing; this is the preset that would be overwritten. */
  const [replaceTarget, setReplaceTarget] = useState<WatermarkPreset | null>(null);
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameDraft, setRenameDraft] = useState('');
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);

  const selectedLayer = textLayers.find(l => l.id === selectedId) ?? null;
  const hasAdjustments = adj.brightness !== 0 || adj.contrast !== 0 || adj.saturation !== 0;
  const selectedSourcePreset = selectedLayer?.sourcePresetId
    ? presets.find(p => p.id === selectedLayer.sourcePresetId) ?? null
    : null;

  // ── Init ─────────────────────────────────────────────────────────────────

  // The picture the server can edit for us: the explicit overwrite target, else whatever the URL points at. Null for
  // anything else (an external image), which is edited in the browser as before.
  const editSource: EditSource | null = overwriteTarget ?? editSourceFromUrl(imageUrl);

  // With a server source the browser only ever holds a screen-sized preview, never the full file.
  const editSourceKey = editSource ? (editSource.kind === 'telescope' ? `t:${editSource.path}` : `p:${editSource.id}`) : '';
  useEffect(() => {
    let canceled = false;
    let objectUrl: string | null = null;
    const img = new Image();
    img.onload  = () => { if (!canceled) { imgRef.current = img; setImgLoaded(true); } };
    img.onerror = () => { if (!canceled) setImgError(true); };
    if (editSource) {
      fetchEditorPreview(editSource).then(blob => {
        if (canceled) return;
        objectUrl = URL.createObjectURL(blob);
        img.src = objectUrl;
      }).catch(() => { if (!canceled) setImgError(true); });
    } else {
      img.src = imageUrl;
    }
    return () => {
      canceled = true;
      img.onload = null;
      img.onerror = null;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
    // editSource is rebuilt on every render; its key is what identifies the picture.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imageUrl, editSourceKey]);


  // ── Canvas sizing ─────────────────────────────────────────────────────────

  // Shape of the picture as it will be saved (rotation and crop included). The panel is sized to it, so a tall
  // stack is not left in the middle of a 1400px slab. The last known shape is kept while a new one is measured.
  // What the viewer this was opened from looks like right now: the editor starts from its panel and its picture, and
  // goes back into them on close. Null when there is no viewer under it, and then the editor just fades in.
  const [handoff] = useState(() => snapshotViewer());
  const [panelAspect, setPanelAspect] = useState<number | null>(handoff?.aspect ?? null);
  // The panel snaps to the picture's width when the editor opens (it would otherwise open wide and shrink), and eases
  // only for later changes of shape, a rotation or a crop.
  const [animatePanel, setAnimatePanel] = useState(false);
  // Where the picture's top-left corner is inside the stage, so the Original chip can sit on the picture itself.
  const [pictureCorner, setPictureCorner] = useState<{ left: number; top: number } | null>(null);
  const [seenAspect, setSeenAspect] = useState<number | null>(handoff?.aspect ?? null);
  if (panelAspect !== seenAspect) {
    setSeenAspect(panelAspect);
    // Only a real change of shape eases; the picture's own aspect and the viewer's differ in the fourth decimal.
    if (seenAspect !== null && panelAspect !== null && Math.abs(panelAspect - seenAspect) > 0.002) setAnimatePanel(true);
  }

  // ── Hand-off with the viewer ──────────────────────────────────────────────

  /** The copy of the viewer's picture that travels between the viewer's spot and the editor's while the panel changes shape. */
  const ghostRef = useRef<{ el: HTMLImageElement; anim: Animation | null; done: boolean } | null>(null);
  const loadedRef = useRef(false);
  const closeTimer = useRef<number | null>(null);

  const removeGhost = useCallback(() => {
    const g = ghostRef.current;
    if (g) { g.anim?.cancel(); g.el.remove(); ghostRef.current = null; }
    rootRef.current?.removeAttribute('data-ghost');
  }, []);

  const addGhost = useCallback((src: string, at: Box): HTMLImageElement | null => {
    const root = rootRef.current;
    if (!root) return null;
    removeGhost();
    const el = document.createElement('img');
    el.src = src;
    el.alt = '';
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'fixed', left: `${at.left}px`, top: `${at.top}px`, width: `${at.width}px`, height: `${at.height}px`,
      transformOrigin: '0 0', pointerEvents: 'none', zIndex: '1',
    });
    root.appendChild(el);
    root.setAttribute('data-ghost', '');
    return el;
  }, [removeGhost]);

  // The viewer steps aside the whole time the editor is open (its panel fades out, see index.css) and comes back on close.
  useLayoutEffect(() => {
    if (!handoff) return;
    document.body.setAttribute('data-image-editing', '');
    return () => {
      document.body.removeAttribute('data-image-editing');
      if (closeTimer.current !== null) window.clearTimeout(closeTimer.current);
      removeGhost();
    };
  }, [handoff, removeGhost]);

  // Open: the panel grows out of the viewer's, and the picture glides from where the viewer showed it to where the stage
  // holds it. The final layout is in place from the first frame, so the canvas is never measured mid-motion.
  useLayoutEffect(() => {
    const panel = panelRef.current;
    const container = containerRef.current;
    if (!handoff || !panel || prefersReducedMotion()) return;
    const target = panel.getBoundingClientRect();
    const dx = Math.max(0, (target.width - handoff.panel.width) / 2);
    const dy = Math.max(0, (target.height - handoff.panel.height) / 2);
    panel.animate(
      [{ clipPath: `inset(${dy}px ${dx}px round 1.5rem)`, opacity: 0 }, { clipPath: 'inset(0px 0px round 1.5rem)', opacity: 1 }],
      { duration: HANDOFF_MS, easing: HANDOFF_EASE },
    );
    if (!handoff.picture || !handoff.src || !handoff.aspect || !container) return;
    const cs = getComputedStyle(container);
    const rect = container.getBoundingClientRect();
    const padL = parseFloat(cs.paddingLeft), padT = parseFloat(cs.paddingTop);
    const stage: Box = {
      left: rect.left + padL, top: rect.top + padT,
      width: container.clientWidth - padL - parseFloat(cs.paddingRight),
      height: container.clientHeight - padT - parseFloat(cs.paddingBottom),
    };
    const to = fitBox(stage, handoff.aspect);
    const el = addGhost(handoff.src, to);
    if (!el) return;
    // The viewer's picture has rounded corners and the editor's canvas is square, so the corners straighten on the way.
    const anim = el.animate([{ transform: flipFrom(handoff.picture, to), borderRadius: '0.75rem' }, { transform: 'none', borderRadius: '0px' }],
      { duration: HANDOFF_MS, easing: HANDOFF_EASE });
    ghostRef.current = { el, anim, done: false };
    anim.finished.then(() => {
      const g = ghostRef.current;
      if (g?.el !== el) return;
      g.done = true;
      if (loadedRef.current) removeGhost();
    }).catch(() => { /* cancelled by a close or an unmount */ });
  // Once, on open: it reads the layout the editor has at its first frame.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Close: the picture glides back to the viewer's spot while the panel fades, then the parent unmounts the editor. The
  // viewer is already coming back underneath (its panel fades in as the editing flag goes), so it lands on itself.
  const requestClose = useCallback(() => {
    if (closeTimer.current !== null) return;
    const panel = panelRef.current;
    const canvas = canvasRef.current;
    if (!handoff || !panel || prefersReducedMotion()) { onClose(); return; }
    document.body.removeAttribute('data-image-editing');
    if (handoff.picture && handoff.src && canvas) {
      const r = canvas.getBoundingClientRect();
      const from: Box = { left: r.left, top: r.top, width: r.width, height: r.height };
      const el = addGhost(handoff.src, from);
      if (el) {
        const anim = el.animate([{ transform: 'none', borderRadius: '0px' }, { transform: flipFrom(handoff.picture, from), borderRadius: '0.75rem' }],
          { duration: HANDOFF_MS - 40, easing: HANDOFF_EASE, fill: 'forwards' });
        ghostRef.current = { el, anim, done: true };
      }
    }
    panel.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 220, easing: 'ease-out', fill: 'forwards' });
    closeTimer.current = window.setTimeout(onClose, HANDOFF_MS - 30);
  }, [handoff, onClose, addGhost]);

  const sizeCanvas = useCallback(() => {
    const canvas    = canvasRef.current;
    const img       = imgRef.current;
    const container = containerRef.current;
    if (!canvas || !img || !container) return;

    // The room the picture has is the stage minus its padding. Sizing from the padded box and letting CSS clamp the canvas
    // squeezed one axis and not the other, so a tall picture came out about 8% too wide.
    const cs = getComputedStyle(container);
    const cw = container.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    const ch = container.clientHeight - parseFloat(cs.paddingTop) - parseFloat(cs.paddingBottom);
    if (cw <= 0 || ch <= 0) return;
    // The canvas matches what the user will actually get: the image rotated,
    // then cropped in that rotated view. Both steps feed the aspect ratio so
    // the preview never stretches.
    const rot90 = rotation === 90 || rotation === 270;
    const baseW = rot90 ? img.naturalHeight : img.naturalWidth;
    const baseH = rot90 ? img.naturalWidth : img.naturalHeight;
    const cropW = appliedCrop ? (appliedCrop.x2 - appliedCrop.x1) : 1;
    const cropH = appliedCrop ? (appliedCrop.y2 - appliedCrop.y1) : 1;
    const aspect = (baseW * cropW) / (baseH * cropH);
    if (Number.isFinite(aspect) && aspect > 0) setPanelAspect(aspect);
    let w = cw, h = cw / aspect;
    if (h > ch) { h = ch; w = ch * aspect; }
    // Cap DPR at 2: beyond that the per-pixel adjustment loop (getImageData →
    // applyPixelAdjustments → putImageData, run on every slider tick) grows
    // fast with no visible gain on the preview.
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width  = Math.floor(w * dpr);
    canvas.height = Math.floor(h * dpr);
    canvas.style.width  = Math.floor(w) + 'px';
    canvas.style.height = Math.floor(h) + 'px';
    setPictureCorner(prev => (prev && prev.left === canvas.offsetLeft && prev.top === canvas.offsetTop ? prev : { left: canvas.offsetLeft, top: canvas.offsetTop }));
  }, [rotation, appliedCrop]);

  // ── Drawing helpers ───────────────────────────────────────────────────────

  const measureText = useCallback((
    ctx: CanvasRenderingContext2D,
    layer: TextLayer,
  ): { maxWidth: number; lineHeight: number; numLines: number } => {
    const lines = layer.text.split('\n');
    ctx.font = `${layer.italic ? 'italic ' : ''}${layer.bold ? 'bold ' : ''}${layer.fontSize}px ${layer.fontFamily}`;
    const maxWidth  = Math.max(...lines.map(l => ctx.measureText(l).width), 1);
    const lineHeight = layer.fontSize * LINE_HEIGHT_RATIO;
    return { maxWidth, lineHeight, numLines: lines.length };
  }, []);

  const drawTextLayer = useCallback((
    ctx: CanvasRenderingContext2D,
    layer: TextLayer,
    cw: number,
    ch: number,
    selected: boolean,
  ) => {
    const lines = layer.text.split('\n');
    const lineHeight = layer.fontSize * LINE_HEIGHT_RATIO;

    ctx.save();
    ctx.globalAlpha = layer.opacity / 100;
    ctx.font = `${layer.italic ? 'italic ' : ''}${layer.bold ? 'bold ' : ''}${layer.fontSize}px ${layer.fontFamily}`;
    ctx.fillStyle   = layer.color;
    ctx.textAlign   = layer.align;
    ctx.textBaseline = 'alphabetic';
    ctx.shadowColor  = 'rgba(0,0,0,0.85)';
    ctx.shadowBlur   = 6;
    ctx.shadowOffsetX = 1;
    ctx.shadowOffsetY = 1;

    ctx.translate(layer.x * cw, layer.y * ch);
    ctx.rotate(layer.angle * Math.PI / 180);

    lines.forEach((line, i) => {
      ctx.fillText(line, 0, i * lineHeight);
    });

    if (selected) {
      const { maxWidth } = measureText(ctx, layer);
      const totalH = lines.length * lineHeight;
      let bx = 0;
      if (layer.align === 'center') bx = -maxWidth / 2;
      if (layer.align === 'right')  bx = -maxWidth;

      ctx.shadowColor = 'transparent';
      ctx.shadowBlur  = 0;
      ctx.globalAlpha = 1;
      ctx.strokeStyle = accentStroke();
      ctx.lineWidth   = 1.5;
      ctx.setLineDash([4, 3]);
      ctx.strokeRect(bx - 5, -layer.fontSize - 4, maxWidth + 10, totalH + 8);
      ctx.setLineDash([]);
    }

    ctx.restore();
  }, [measureText]);

  const drawCropOverlay = useCallback((
    ctx: CanvasRenderingContext2D,
    crop: CropRect,
    cw: number,
    ch: number,
  ) => {
    const x1 = Math.min(crop.x1, crop.x2) * cw;
    const y1 = Math.min(crop.y1, crop.y2) * ch;
    const x2 = Math.max(crop.x1, crop.x2) * cw;
    const y2 = Math.max(crop.y1, crop.y2) * ch;
    const w  = x2 - x1, h = y2 - y1;

    // dim outside
    ctx.fillStyle = 'rgba(0,0,0,0.55)';
    ctx.fillRect(0, 0, cw, y1);
    ctx.fillRect(0, y2, cw, ch - y2);
    ctx.fillRect(0, y1, x1, h);
    ctx.fillRect(x2, y1, cw - x2, h);

    // border
    ctx.strokeStyle = accentStroke();
    ctx.lineWidth   = 2;
    ctx.strokeRect(x1, y1, w, h);

    // rule-of-thirds
    ctx.strokeStyle = 'rgba(255,255,255,0.22)';
    ctx.lineWidth   = 1;
    ctx.beginPath();
    for (let i = 1; i <= 2; i++) {
      ctx.moveTo(x1 + w * i / 3, y1); ctx.lineTo(x1 + w * i / 3, y2);
      ctx.moveTo(x1, y1 + h * i / 3); ctx.lineTo(x2, y1 + h * i / 3);
    }
    ctx.stroke();

    // corner + edge handles
    const hs = HANDLE_SIZE;
    const handles: [number, number][] = [
      [x1, y1], [x1 + w / 2, y1], [x2, y1],
      [x2, y1 + h / 2],
      [x2, y2], [x1 + w / 2, y2], [x1, y2],
      [x1, y1 + h / 2],
    ];
    handles.forEach(([hx, hy]) => {
      ctx.fillStyle   = '#fff';
      ctx.strokeStyle = accentStroke();
      ctx.lineWidth   = 1.5;
      ctx.fillRect(hx - hs / 2, hy - hs / 2, hs, hs);
      ctx.strokeRect(hx - hs / 2, hy - hs / 2, hs, hs);
    });
  }, []);

  // ── Main draw ─────────────────────────────────────────────────────────────

  const draw = useCallback(() => {
    const canvas = canvasRef.current;
    const img    = imgRef.current;
    if (!canvas || !img || !imgLoaded) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { width: cw, height: ch } = canvas;
    ctx.clearRect(0, 0, cw, ch);

    // ── image ──
    ctx.save();
    const { destW, destH } = applyImageTransform(ctx, cw, ch, rotation, flipH, flipV);
    const src = appliedCrop
      ? cropToSourceRect(appliedCrop, rotation)
      : { x1: 0, y1: 0, x2: 1, y2: 1 };
    ctx.drawImage(img,
      src.x1 * img.naturalWidth, src.y1 * img.naturalHeight,
      (src.x2 - src.x1) * img.naturalWidth, (src.y2 - src.y1) * img.naturalHeight,
      0, 0, destW, destH);
    ctx.restore();

    // pixel-based adjustments (works in all browsers)
    if (!comparing && (adj.brightness !== 0 || adj.contrast !== 0 || adj.saturation !== 0)) {
      const id = ctx.getImageData(0, 0, cw, ch);
      applyPixelAdjustments(id.data, adj.brightness, adj.contrast, adj.saturation);
      ctx.putImageData(id, 0, 0);
    }

    // ── marks, then text over them ──
    drawMarks(ctx, marks, cw, ch, activeTool === 'marks' ? selectedMarkId : null);

    // ── text layers ──
    textLayers.forEach(l => drawTextLayer(ctx, l, cw, ch, l.id === selectedId));

    // ── crop overlay ──
    if (cropDraft && cropMode) {
      drawCropOverlay(ctx, cropDraft, cw, ch);
    }
  }, [imgLoaded, flipH, flipV, rotation, appliedCrop, adj, comparing, textLayers, selectedId, marks, selectedMarkId, activeTool, cropDraft, cropMode, drawTextLayer, drawCropOverlay]);

  // Coalesce redraws into one animation frame. Slider onChange fires at pointer
  // rate (60-120Hz) and each draw() runs a full-frame getImageData/pixel-loop/
  // putImageData pass, so without this a retina drag queues dozens of redundant
  // passes per visible frame.
  const drawRafRef = useRef<number | null>(null);
  // The frame runs the newest draw, not the one that scheduled it. A change that arrives while a frame is already
  // waiting (a slider also updates the selected text layer one render later) is not scheduled again, so a draw
  // captured at scheduling time would paint the previous values and the preview would trail the controls.
  const drawRef = useRef(draw);
  useEffect(() => { drawRef.current = draw; });
  const scheduleDraw = useCallback(() => {
    if (drawRafRef.current != null) return;
    drawRafRef.current = requestAnimationFrame(() => {
      drawRafRef.current = null;
      drawRef.current();
    });
  }, []);
  useEffect(() => () => {
    if (drawRafRef.current != null) cancelAnimationFrame(drawRafRef.current);
  }, []);

  // Size canvas then draw when image first loads
  useEffect(() => {
    if (!imgLoaded) return;
    sizeCanvas();
    draw();
  }, [imgLoaded, sizeCanvas, draw]);

  // The panel is sized to the picture, so a rotation or crop that changes its shape changes the canvas area while the panel
  // eases to its new width. Measuring once, at the moment of the change, left the picture at the old size inside the new space.
  useEffect(() => {
    const el = containerRef.current;
    if (!el || !imgLoaded) return;
    // Resizing a canvas clears it, so it is drawn again straight away, in the same callback. Waiting for the next frame
    // left the cleared canvas on screen when the last notification of the panel's easing came in.
    const observer = new ResizeObserver(() => { sizeCanvas(); drawRef.current(); });
    observer.observe(el);
    return () => observer.disconnect();
  }, [imgLoaded, sizeCanvas]);

  // The traveling copy of the picture gives way to the canvas once the canvas has its first draw (and the glide is over).
  useEffect(() => {
    loadedRef.current = imgLoaded || imgError;
    if ((imgLoaded || imgError) && ghostRef.current?.done && closeTimer.current === null) removeGhost();
  }, [imgLoaded, imgError, removeGhost]);

  // Redraw on every state change (coalesced to one frame)
  useEffect(() => { scheduleDraw(); }, [scheduleDraw, draw]);

  // ── Crop hit-testing ──────────────────────────────────────────────────────

  const getCropHandle = useCallback((px: number, py: number, crop: CropRect, cw: number, ch: number): CropHandle => {
    const x1 = Math.min(crop.x1, crop.x2) * cw;
    const y1 = Math.min(crop.y1, crop.y2) * ch;
    const x2 = Math.max(crop.x1, crop.x2) * cw;
    const y2 = Math.max(crop.y1, crop.y2) * ch;
    const w  = x2 - x1, h = y2 - y1;
    const T  = HANDLE_SIZE + 4; // tolerance in px

    const near = (ax: number, ay: number) => Math.abs(px - ax) <= T && Math.abs(py - ay) <= T;

    if (near(x1,           y1))           return 'nw';
    if (near(x1 + w / 2,   y1))           return 'n';
    if (near(x2,           y1))           return 'ne';
    if (near(x2,           y1 + h / 2))   return 'e';
    if (near(x2,           y2))           return 'se';
    if (near(x1 + w / 2,   y2))           return 's';
    if (near(x1,           y2))           return 'sw';
    if (near(x1,           y1 + h / 2))   return 'w';
    if (px >= x1 && px <= x2 && py >= y1 && py <= y2) return 'move';
    return 'new';
  }, []);

  // ── Text hit-testing ──────────────────────────────────────────────────────

  const hitTestText = useCallback((px: number, py: number, canvas: HTMLCanvasElement): TextLayer | null => {
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    const cw = canvas.width, ch = canvas.height;

    for (let i = textLayers.length - 1; i >= 0; i--) {
      const l     = textLayers[i];
      const cx    = l.x * cw, cy = l.y * ch;
      const angle = l.angle * Math.PI / 180;

      // Transform mouse into text-local space (un-rotate around anchor)
      const dx  =  (px - cx), dy = (py - cy);
      const cos = Math.cos(-angle), sin = Math.sin(-angle);
      const lx  = cos * dx - sin * dy;
      const ly  = sin * dx + cos * dy;

      const { maxWidth, lineHeight, numLines } = measureText(ctx, l);
      const totalH = numLines * lineHeight;
      let bx = 0;
      if (l.align === 'center') bx = -maxWidth / 2;
      if (l.align === 'right')  bx = -maxWidth;

      const boxX1 = bx - 8, boxX2 = bx + maxWidth + 8;
      const boxY1 = -l.fontSize - 8, boxY2 = totalH - l.fontSize + 8;

      if (lx >= boxX1 && lx <= boxX2 && ly >= boxY1 && ly <= boxY2) return l;
    }
    return null;
  }, [textLayers, measureText]);

  // ── Load a layer's settings into the sidebar ──────────────────────────────

  const loadLayerIntoSidebar = (l: Omit<TextLayer, 'id' | 'x' | 'y' | 'sourcePresetId'>) => {
    setTText(l.text); setTSize(l.fontSize); setTFont(l.fontFamily);
    setTColor(l.color); setTBold(l.bold); setTItalic(l.italic);
    setTOpacity(l.opacity); setTAlign(l.align); setTAngle(l.angle);
  };

  // ── Mouse events ──────────────────────────────────────────────────────────

  const getCropCursor = (handle: CropHandle): string => {
    const map: Record<CropHandle, string> = {
      new: 'crosshair', move: 'move',
      nw: 'nw-resize', n: 'ns-resize', ne: 'ne-resize',
      e: 'ew-resize', se: 'se-resize', s: 'ns-resize',
      sw: 'sw-resize', w: 'ew-resize',
    };
    return map[handle];
  };

  // ── Pinch / wheel zoom ────────────────────────────────────────────────────
  // The canvas is scaled with a CSS transform only. Pointer maths reads getBoundingClientRect,
  // so crop and text hit-testing stay correct while zoomed.
  const MAX_ZOOM = 8;
  const [view, setView] = useState({ s: 1, x: 0, y: 0 });
  const viewRef = useRef(view);
  useEffect(() => { viewRef.current = view; }, [view]);

  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const apply = (s: number, x: number, y: number) => {
      const ns = Math.min(MAX_ZOOM, Math.max(1, s));
      if (ns === 1) { setView({ s: 1, x: 0, y: 0 }); return; }
      const lx = (el.clientWidth * ns) / 2;
      const ly = (el.clientHeight * ns) / 2;
      setView({ s: ns, x: Math.max(-lx, Math.min(lx, x)), y: Math.max(-ly, Math.min(ly, y)) });
    };
    // Zoom by `factor` keeping the point under (clientX, clientY) fixed.
    const zoomAt = (factor: number, clientX: number, clientY: number, dx = 0, dy = 0) => {
      const r = el.getBoundingClientRect();
      const px = clientX - (r.left + r.width / 2);
      const py = clientY - (r.top + r.height / 2);
      const { s, x, y } = viewRef.current;
      const ns = Math.min(MAX_ZOOM, Math.max(1, s * factor));
      const k = ns / s;
      apply(ns, px - (px - x) * k + dx, py - (py - y) * k + dy);
    };

    const onWheel = (e: WheelEvent) => {
      // Trackpad pinch arrives as a wheel event with ctrlKey set.
      if (e.ctrlKey || e.metaKey) {
        e.preventDefault();
        zoomAt(Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
      } else if (viewRef.current.s > 1) {
        e.preventDefault();
        const { s, x, y } = viewRef.current;
        apply(s, x - e.deltaX, y - e.deltaY);
      }
    };

    let last: { dist: number; cx: number; cy: number } | null = null;
    const measure = (t: TouchList) => {
      const a = t[0], b = t[1];
      return { dist: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2 };
    };
    const onTouchStart = (e: TouchEvent) => { last = e.touches.length === 2 ? measure(e.touches) : null; };
    const onTouchMove = (e: TouchEvent) => {
      if (e.touches.length !== 2) return;
      e.preventDefault();
      const m = measure(e.touches);
      if (last && last.dist > 0) zoomAt(m.dist / last.dist, m.cx, m.cy, m.cx - last.cx, m.cy - last.cy);
      last = m;
    };
    const onTouchEnd = (e: TouchEvent) => { last = e.touches.length === 2 ? measure(e.touches) : null; };

    el.addEventListener('wheel', onWheel, { passive: false });
    el.addEventListener('touchstart', onTouchStart, { passive: true });
    el.addEventListener('touchmove', onTouchMove, { passive: false });
    el.addEventListener('touchend', onTouchEnd);
    el.addEventListener('touchcancel', onTouchEnd);
    return () => {
      el.removeEventListener('wheel', onWheel);
      el.removeEventListener('touchstart', onTouchStart);
      el.removeEventListener('touchmove', onTouchMove);
      el.removeEventListener('touchend', onTouchEnd);
      el.removeEventListener('touchcancel', onTouchEnd);
    };
  }, []);

  const [canvasCursor, setCanvasCursor] = useState<string>('crosshair');

  const onMouseDown = (e: React.MouseEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { x: px, y: py } = eventToCanvasPx(canvas, e);
    const { width: cw, height: ch } = canvas;

    // ── crop mode ──
    if (cropMode) {
      if (cropDraft) {
        const handle = getCropHandle(px, py, cropDraft, cw, ch);
        cropHandleRef.current     = handle;
        cropDragStartRef.current  = { mouseX: px, mouseY: py, crop: { ...cropDraft } };
      } else {
        cropHandleRef.current     = 'new';
        setCanvasCursor('crosshair');
        cropDragStartRef.current  = { mouseX: px, mouseY: py, crop: { x1: px / cw, y1: py / ch, x2: px / cw, y2: py / ch } };
        setCropDraft({ x1: px / cw, y1: py / ch, x2: px / cw, y2: py / ch });
      }
      return;
    }

    // ── marks: only while the Marks tool is open, so a stray press on a mark never moves it from another tool ──
    if (activeTool === 'marks') {
      const ctx = canvas.getContext('2d');
      const markHit = ctx ? hitTestMark(ctx, marks, px, py, cw, ch) : null;
      if (markHit) {
        setSelectedMarkId(markHit.id);
        markDrag.current = { id: markHit.id, dx: px / cw - markHit.x, dy: py / ch - markHit.y };
      } else {
        setSelectedMarkId(null);
      }
      return;
    }

    // ── text hit test (works in any other tool) ──
    const hit = hitTestText(px, py, canvas);
    if (hit) {
      setSelectedId(hit.id);
      isDragging.current = true;
      dragId.current     = hit.id;
      dragOffset.current = { dx: px / cw - hit.x, dy: py / ch - hit.y };
      loadLayerIntoSidebar(hit);
      return;
    }

    // Text is only added from the panel's Add buttons, so a click on empty picture just deselects.
    setSelectedId(null);
  };

  const onMouseMove = (e: { clientX: number; clientY: number }) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const { x: px, y: py } = eventToCanvasPx(canvas, e);
    const { width: cw, height: ch } = canvas;

    // Update cursor during crop hover
    if (cropMode) {
      if (cropDraft && !cropDragStartRef.current) {
        const h = getCropHandle(px, py, cropDraft, cw, ch);
        setCanvasCursor(getCropCursor(h));
      }
    }

    // ── crop drag ──
    if (cropMode && cropDragStartRef.current) {
      const { mouseX: mx0, mouseY: my0, crop: c0 } = cropDragStartRef.current;
      const handle = cropHandleRef.current;
      const dx = (px - mx0) / cw, dy = (py - my0) / ch;

      let { x1, y1, x2, y2 } = c0;

      switch (handle) {
        case 'new':  x2 = clamp(c0.x1 + (px - mx0) / cw); y2 = clamp(c0.y1 + (py - my0) / ch); break;
        case 'move':
          x1 = clamp(c0.x1 + dx); y1 = clamp(c0.y1 + dy);
          x2 = clamp(c0.x2 + dx); y2 = clamp(c0.y2 + dy);
          // keep within bounds when moving
          if (x1 < 0)  { x2 -= x1; x1 = 0; }
          if (x2 > 1)  { x1 -= x2 - 1; x2 = 1; }
          if (y1 < 0)  { y2 -= y1; y1 = 0; }
          if (y2 > 1)  { y1 -= y2 - 1; y2 = 1; }
          break;
        case 'nw': x1 = clamp(c0.x1 + dx); y1 = clamp(c0.y1 + dy); break;
        case 'n':  y1 = clamp(c0.y1 + dy); break;
        case 'ne': x2 = clamp(c0.x2 + dx); y1 = clamp(c0.y1 + dy); break;
        case 'e':  x2 = clamp(c0.x2 + dx); break;
        case 'se': x2 = clamp(c0.x2 + dx); y2 = clamp(c0.y2 + dy); break;
        case 's':  y2 = clamp(c0.y2 + dy); break;
        case 'sw': x1 = clamp(c0.x1 + dx); y2 = clamp(c0.y2 + dy); break;
        case 'w':  x1 = clamp(c0.x1 + dx); break;
        default: {
          // A new CropHandle must define how it moves the rect; without this
          // the drag would silently do nothing.
          const _exhaustive: never = handle;
          void _exhaustive;
        }
      }

      setCropDraft({ x1, y1, x2, y2 });
      return;
    }

    // ── mark drag ──
    if (markDrag.current) {
      const { id, dx, dy } = markDrag.current;
      const nx = clamp(px / cw - dx);
      const ny = clamp(py / ch - dy);
      setMarks(prev => prev.map(m => m.id === id ? { ...m, x: nx, y: ny } : m));
      return;
    }

    // ── text drag ──
    if (isDragging.current && dragId.current) {
      const nx = clamp(px / cw - dragOffset.current.dx);
      const ny = clamp(py / ch - dragOffset.current.dy);
      setTextLayers(prev => prev.map(l =>
        l.id === dragId.current ? { ...l, x: nx, y: ny } : l,
      ));
    }
  };

  const onMouseUp = () => {
    if (cropDragStartRef.current) {
      cropDragStartRef.current = null;
    }
    isDragging.current = false;
    dragId.current     = null;
    markDrag.current   = null;
  };

  // The editor opens over the viewer it was launched from. Take focus off that viewer's toolbar, and hand it
  // back on close so keyboard users land where they were.
  useEffect(() => {
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    rootRef.current?.focus();
    return () => previous?.focus?.();
  }, []);

  // Move and release are tracked on the window, not the canvas: a fast drag leaves the canvas
  // before the next mousemove lands on it, and a mouseup outside it would never arrive, leaving
  // the crop box or text label stuck to the cursor's last position.
  useEffect(() => {
    const move = (e: MouseEvent) => onMouseMove(e);
    const up = () => onMouseUp();
    window.addEventListener('mousemove', move);
    window.addEventListener('mouseup', up);
    return () => {
      window.removeEventListener('mousemove', move);
      window.removeEventListener('mouseup', up);
    };
  });

  // ── Sidebar → selected layer sync ─────────────────────────────────────────

  useEffect(() => {
    const id = selectedIdRef.current;
    if (!id) return;
    setTextLayers(prev => prev.map(l =>
      l.id === id
        ? { ...l, text: tText, fontSize: tSize, fontFamily: tFont, color: tColor,
            bold: tBold, italic: tItalic, opacity: tOpacity, align: tAlign, angle: tAngle }
        : l,
    ));
  }, [tText, tSize, tFont, tColor, tBold, tItalic, tOpacity, tAlign, tAngle]);

  // ── Crop actions ──────────────────────────────────────────────────────────

  const confirmCrop = useCallback(() => {
    if (!cropDraft) return;
    const crop: CropRect = {
      x1: Math.min(cropDraft.x1, cropDraft.x2),
      y1: Math.min(cropDraft.y1, cropDraft.y2),
      x2: Math.max(cropDraft.x1, cropDraft.x2),
      y2: Math.max(cropDraft.y1, cropDraft.y2),
    };
    if (crop.x2 - crop.x1 < 0.01 || crop.y2 - crop.y1 < 0.01) return;
    setAppliedCrop(crop);
    setCropDraft(null);
    // Re-anchor text positions to cropped space
    setTextLayers(prev => prev.map(l => ({
      ...l,
      x: (l.x - crop.x1) / (crop.x2 - crop.x1),
      y: (l.y - crop.y1) / (crop.y2 - crop.y1),
    })));
    setMarks(prev => prev.map(m => ({
      ...m,
      x: clamp((m.x - crop.x1) / (crop.x2 - crop.x1)),
      y: clamp((m.y - crop.y1) / (crop.y2 - crop.y1)),
    })));
    setCropping(false);
  }, [cropDraft]);

  const addMark = () => {
    const mark = newMark(selectedMark ?? marks[marks.length - 1] ?? null);
    setMarks(prev => [...prev, mark]);
    setSelectedMarkId(mark.id);
  };
  const removeMark = (id: string) => {
    setMarks(prev => prev.filter(m => m.id !== id));
    setSelectedMarkId(cur => cur === id ? null : cur);
  };
  const patchMark = (id: string, patch: Partial<EditMark>) =>
    setMarks(prev => prev.map(m => m.id === id ? { ...m, ...patch } : m));

  const resetCrop = () => { setCropDraft(null); setAppliedCrop(null); };
  const cancelCrop = () => { setCropDraft(null); setCropping(false); };

  // ── Rotate ────────────────────────────────────────────────────────────────

  const rotateBy = (deltaDeg: 90 | -90) => {
    setRotation(prev => nextRotation(prev, deltaDeg));
    // A crop rect is stored in the pre-rotation on-screen space; rotating would
    // reinterpret it against the new axes. Drop it rather than smear the image.
    setCropDraft(null);
    setAppliedCrop(null);
  };

  // ── Watermark helpers ─────────────────────────────────────────────────────

  // New text in the middle of the picture, styled like the last text edited but always starting with the placeholder
  // (the sidebar's own text is whatever label was last selected, such as a © watermark). Selecting it opens its controls.
  const addText = () => {
    const layer: TextLayer = {
      id: crypto.randomUUID(),
      text: t('imageEditorModal.textPanel.defaultText'),
      x: 0.5, y: 0.5,
      fontSize: tSize, fontFamily: tFont, color: tColor,
      bold: tBold, italic: tItalic, opacity: tOpacity, align: 'center', angle: tAngle,
    };
    setTextLayers(prev => [...prev, layer]);
    setSelectedId(layer.id);
    loadLayerIntoSidebar(layer);
  };

  const addWatermark = () => {
    const layer: TextLayer = {
      id: crypto.randomUUID(),
      text: `© ${new Date().getFullYear()}`,
      x: 0.03, y: 0.93,
      fontSize: 20, fontFamily: FONTS[0].value, color: '#ffffff',
      bold: false, italic: false, opacity: 70, align: 'left', angle: 0,
    };
    setTextLayers(prev => [...prev, layer]);
    setSelectedId(layer.id);
    loadLayerIntoSidebar(layer);
    setActiveTool('text');
  };

  /**
   * Apply a saved watermark to the picture.
   *
   * Re-applying the same watermark replaces the block it added last time
   * instead of stacking a second copy. Every other watermark adds its own
   * block, so a user can combine a title and a copyright line if they keep two.
   */
  const applyPreset = (p: WatermarkPreset) => {
    const canvas = canvasRef.current;
    if (!canvas || !imgLoaded) return;
    const fields = presetToTextBlock(p, canvas.height);
    // One block per saved watermark, keyed by the preset. A second click (or
    // one that lands before the previous state committed) updates that block
    // instead of stacking a copy.
    const id = `preset:${p.id}`;
    const target: TextLayer = { id, ...fields, sourcePresetId: p.id };
    setTextLayers(prev => (prev.some(l => l.id === id)
      ? prev.map(l => (l.id === id ? target : l))
      : [...prev, target]));
    setSelectedId(id);
    loadLayerIntoSidebar(fields);
    setActiveTool('text');
  };

  /**
   * Persist a whole-array replacement optimistically, then reconcile with the
   * server. The override is what keeps the list from falling back to the stale
   * server value for the length of the refetch; it is dropped only after the
   * refetch lands or the write fails.
   */
  const persistPresets = async (updated: WatermarkPreset[], failureMessage: string): Promise<boolean> => {
    if (presetBusyRef.current) return false;
    presetBusyRef.current = true;
    setPresetBusy(true);
    setPresetError('');
    setPresetsOverride(updated);
    try {
      await saveWatermarkPresets(updated);
      await queryClient.invalidateQueries({ queryKey: ['watermark-presets'] });
      setPresetsOverride(null);
      return true;
    } catch {
      // Roll back so the sidebar never shows a preset that silently vanishes
      // on the next list load.
      setPresetsOverride(null);
      setPresetError(failureMessage);
      return false;
    } finally {
      presetBusyRef.current = false;
      setPresetBusy(false);
    }
  };

  const saveAsPreset = async () => {
    const name = normalizePresetName(savePresetName);
    const layer = selectedLayer;
    const canvas = canvasRef.current;
    if (!name || !layer || !canvas || !imgLoaded) return;
    // Never write the whole array from an unknown list: a failed or still
    // loading GET would otherwise replace the saved watermarks with just this one.
    if (presetsLoading || presetsQueryError) return;

    const existing = findPresetByName(presets, name);
    if (!existing && presets.length >= MAX_WATERMARK_PRESETS) {
      setPresetError(t('imageEditorModal.presets.maxReached', { count: MAX_WATERMARK_PRESETS }));
      return;
    }
    // A name already in the list is not silently overwritten: the first click
    // turns the form into a Replace confirmation, the second one writes.
    if (existing && replaceTarget?.id !== existing.id) {
      setReplaceTarget(existing);
      return;
    }

    const saved = layerToPreset({
      id: existing?.id ?? crypto.randomUUID(),
      name,
      layer,
      canvasHeight: canvas.height,
    });
    const updated = existing ? presets.map(p => (p.id === existing.id ? saved : p)) : [...presets, saved];
    if (await persistPresets(updated, t('imageEditorModal.presets.saveFailed'))) {
      setSavePresetName('');
      setShowSavePreset(false);
      setReplaceTarget(null);
    }
  };

  const startRename = (preset: WatermarkPreset) => {
    setRenamingId(preset.id);
    setRenameDraft(preset.name);
    setConfirmDeleteId(null);
    setPresetError('');
  };

  const cancelRename = () => {
    setRenamingId(null);
    setRenameDraft('');
  };

  const commitRename = async () => {
    const preset = presets.find(p => p.id === renamingId);
    if (!preset) return;
    const name = normalizePresetName(renameDraft);
    if (!name) return;
    if (presets.some(p => p.id !== preset.id && presetNameKey(p.name) === presetNameKey(name))) {
      setPresetError(t('imageEditorModal.presets.nameTaken'));
      return;
    }
    const updated = presets.map(p => (p.id === preset.id ? { ...p, name } : p));
    if (await persistPresets(updated, t('imageEditorModal.presets.renameFailed'))) cancelRename();
  };

  /** Overwrite a saved watermark with the block currently selected on the picture. */
  const updatePresetFromSelection = async () => {
    const preset = selectedSourcePreset;
    const layer = selectedLayer;
    const canvas = canvasRef.current;
    if (!preset || !layer || !canvas || !imgLoaded) return;
    const updated = presets.map(p => (p.id === preset.id
      ? layerToPreset({ id: p.id, name: p.name, layer, canvasHeight: canvas.height })
      : p));
    await persistPresets(updated, t('imageEditorModal.presets.updateFailed'));
  };

  const deletePreset = async (id: string) => {
    const updated = presets.filter(p => p.id !== id);
    if (await persistPresets(updated, t('imageEditorModal.presets.deleteFailed'))) {
      setConfirmDeleteId(null);
    }
  };

  // ── Save ──────────────────────────────────────────────────────────────────

  /** What was done to the picture's frame, in the order the server applies it: crop the source, flip, then turn. */
  const geometryEdit = (): GeometryEdit => ({
    ...(appliedCrop ? { crop: cropToSourceRect(appliedCrop, rotation) } : {}),
    flipH, flipV, rotation,
  });

  /** The text layers as a transparent PNG with the result's shape, capped at about 4 MP; the server scales it up. */
  const renderTextOverlay = async (display: HTMLCanvasElement): Promise<Blob | undefined> => {
    if (textLayers.length === 0 && marks.length === 0) return undefined;
    const k = Math.min(
      OVERLAY_MAX_SIDE / Math.max(display.width, display.height),
      Math.sqrt(OVERLAY_MAX_PIXELS / (display.width * display.height)),
    );
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(display.width * k));
    canvas.height = Math.max(1, Math.round(display.height * k));
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error(t('imageEditorModal.save.exportFailed'));
    drawMarks(ctx, marks, canvas.width, canvas.height);
    drawTextLayersForExport(ctx, textLayers, canvas.width, canvas.height, display.width, display.height);
    const blob = await new Promise<Blob>((resolve, reject) =>
      canvas.toBlob(b => b ? resolve(b) : reject(new Error(t('imageEditorModal.save.exportFailed'))), 'image/png'),
    );
    canvas.width = 0;
    canvas.height = 0;
    return blob;
  };

  /** Save by telling the server what to do. The full-size picture never enters the browser. */
  const saveOnServer = async (source: EditSource, mode: 'new' | 'overwrite', display: HTMLCanvasElement, confirmLinked: boolean) => {
    // An empty title is the honest default: an overwrite keeps the picture's name, and a
    // copy falls back to the source's stem server-side.
    const title = saveTitle.trim();
    if (mode === 'overwrite' && !(overwriteTarget && (overwriteTarget.kind === 'processed' || date))) {
      // An original can only be replaced inside its own night; callers do not offer this without one.
      throw new Error(t('imageEditorModal.save.saveFailed'));
    }
    await editImageOnServer({
      source,
      edit: geometryEdit(),
      adjust: adj,
      title,
      save: mode === 'overwrite'
        ? { mode: 'overwrite', ...(confirmLinked ? { confirmLinked: true } : {}) }
        : { mode: 'new', target: date && sourceKind === 'telescope' ? 'library' : 'processed', objectId, date },
    }, await renderTextOverlay(display));
  };

  const handleSave = async (mode: 'new' | 'overwrite', confirmLinked = false) => {
    const img     = imgRef.current;
    const display = canvasRef.current;
    if (!img || !display) return;
    if (mode === 'overwrite' && !overwriteTarget) return;

    setSavingMode(mode);
    setSaveError('');
    setAskLinkedReplace(false);
    try {
      if (editSource) {
        await saveOnServer(editSource, mode, display, confirmLinked);
        onSaved();
        requestClose();
        return;
      }
      const offscreen = document.createElement('canvas');
      const src = appliedCrop
        ? cropToSourceRect(appliedCrop, rotation)
        : { x1: 0, y1: 0, x2: 1, y2: 1 };
      const sx = src.x1 * img.naturalWidth;
      const sy = src.y1 * img.naturalHeight;
      const sw = (src.x2 - src.x1) * img.naturalWidth;
      const sh = (src.y2 - src.y1) * img.naturalHeight;

      // Output dimensions follow the rotated source rect.
      const rot90 = rotation === 90 || rotation === 270;
      offscreen.width  = Math.round(rot90 ? sh : sw);
      offscreen.height = Math.round(rot90 ? sw : sh);
      const ctx = offscreen.getContext('2d');
      if (!ctx) throw new Error(t('imageEditorModal.save.exportFailed'));

      // Image
      ctx.save();
      const { destW, destH } = applyImageTransform(
        ctx, offscreen.width, offscreen.height, rotation, flipH, flipV,
      );
      ctx.drawImage(img, sx, sy, sw, sh, 0, 0, destW, destH);
      ctx.restore();

      // Pixel adjustments at full res
      if (adj.brightness !== 0 || adj.contrast !== 0 || adj.saturation !== 0) {
        // In strips: one getImageData over a 24 MP frame is a third full-size copy on top of the decoded picture and
        // this canvas, which is enough for Safari to kill the tab with no error. The adjustment is per pixel.
        for (let y = 0; y < offscreen.height; y += EXPORT_STRIP_ROWS) {
          const rows = Math.min(EXPORT_STRIP_ROWS, offscreen.height - y);
          const strip = ctx.getImageData(0, y, offscreen.width, rows);
          applyPixelAdjustments(strip.data, adj.brightness, adj.contrast, adj.saturation);
          ctx.putImageData(strip, 0, y);
        }
      }

      // Marks, then text layers, at full resolution
      drawMarks(ctx, marks, offscreen.width, offscreen.height);
      drawTextLayersForExport(ctx, textLayers, offscreen.width, offscreen.height, display.width, display.height);

      const blob = await new Promise<Blob>((resolve, reject) =>
        offscreen.toBlob(b => b ? resolve(b) : reject(new Error(t('imageEditorModal.save.exportFailed'))), 'image/jpeg', 0.93),
      );
      // Safari keeps a canvas's backing store until it is resized, so give the memory back before the upload.
      offscreen.width = 0;
      offscreen.height = 0;

      // A blank title names the copy after the picture's own stem, the same default the
      // server-side save uses.
      const title = saveTitle.trim() || imageName.replace(/\.[^.]+$/, '');
      const file  = new File([blob], `${title}.jpg`, { type: 'image/jpeg' });

      if (mode === 'overwrite' && overwriteTarget) {
        if (overwriteTarget.kind === 'processed') {
          await overwriteProcessedImage(objectId, overwriteTarget.id, file);
        } else if (date) {
          await uploadLibraryFile(
            objectId, date, file, overwriteTarget.path,
            appliedCrop || rotation !== 0 || flipH || flipV ? geometryEdit() : undefined,
          );
        } else {
          // An original can only be replaced inside its own night; callers do not offer this without one.
          throw new Error(t('imageEditorModal.save.saveFailed'));
        }
      } else if (!date) {
        await uploadObjectProcessedImage(objectId, file);
      } else if (sourceKind === 'telescope') {
        await uploadLibraryFile(objectId, date, file);
      } else {
        await uploadProcessedImage(objectId, date, file, title, 'Created with image editor');
      }

      onSaved();
      requestClose();
    } catch (err) {
      if (err instanceof ApiRequestError && err.code === 'LINKED_REPLACE_UNCONFIRMED') {
        setAskLinkedReplace(true);
      } else {
        setSaveError(err instanceof Error ? err.message : t('imageEditorModal.save.saveFailed'));
      }
    } finally {
      setSavingMode(null);
    }
  };

  // ── Keyboard ──────────────────────────────────────────────────────────────

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') requestClose();
      if ((e.key === 'Delete' || e.key === 'Backspace') && selectedId &&
          !(e.target instanceof HTMLInputElement) && !(e.target instanceof HTMLTextAreaElement)) {
        setTextLayers(prev => prev.filter(l => l.id !== selectedId));
        setSelectedId(null);
      }
      if (e.key === 'Enter' && cropMode && cropDraft) {
        confirmCrop();
      }
    };
    const isTyping = (e: KeyboardEvent) =>
      e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement;
    const onCompareDown = (e: KeyboardEvent) => { if (e.key === '\\' && !isTyping(e)) setComparing(true); };
    const onCompareUp = (e: KeyboardEvent) => { if (e.key === '\\') setComparing(false); };
    const stopComparing = () => setComparing(false);
    window.addEventListener('keydown', onKey);
    window.addEventListener('keydown', onCompareDown);
    window.addEventListener('keyup', onCompareUp);
    window.addEventListener('blur', stopComparing);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('keydown', onCompareDown);
      window.removeEventListener('keyup', onCompareUp);
      window.removeEventListener('blur', stopComparing);
    };
  }, [requestClose, selectedId, cropMode, cropDraft, confirmCrop]);

  // ── Dynamic cursor for crop mode ──────────────────────────────────────────

  const canvasCursorStyle = cropMode
    ? (cropDraft ? canvasCursor : 'crosshair')
    : 'default';

  // ── Shared Tailwind helpers ───────────────────────────────────────────────

  const toolBtn = (active: boolean) =>
    `flex min-h-[3.25rem] flex-col items-center justify-center gap-0.5 p-2 rounded-xl text-[0.6875rem] font-medium transition ${
      active
        ? 'bg-slate-800 text-accent-400'
        : 'hover:bg-slate-800/60 text-slate-400'
    }`;

  const toggleBtn = (active: boolean) =>
    `flex-1 flex items-center justify-center h-10 rounded-xl text-sm font-medium transition ${
      active
        ? 'bg-accent-500/20 text-accent-400'
        : 'bg-slate-800 text-slate-400 hover:bg-slate-700'
    }`;

  // The spec's input: 40px tall, 14px, slate-800 at about 70% over a slate-700 border, amber border and ring on focus.
  const inputBase = 'w-full px-3 rounded-xl text-sm border bg-slate-800/70 border-slate-700 text-slate-200 placeholder-slate-500 outline-none transition focus:border-accent-500/40 focus:ring-2 focus:ring-accent-500/30';
  const inputCls = `${inputBase} h-10`;

  // Mirrors handleSave: a new version becomes a titled processed picture unless it is a raw file with a night.
  const titleUsed = sourceKind === 'processed' || !date;

  const label = `block mb-1 ${FIELD_LABEL}`;

  // Measures the picture as it will be saved (rotation and crop included, adjustments not) on a
  // small copy, so the analysis is instant even for a 50 MP stack.
  const autoAdjust = () => {
    const img = imgRef.current;
    if (!img) return;
    const src = appliedCrop ? cropToSourceRect(appliedCrop, rotation) : { x1: 0, y1: 0, x2: 1, y2: 1 };
    const sx = src.x1 * img.naturalWidth, sy = src.y1 * img.naturalHeight;
    const sw = (src.x2 - src.x1) * img.naturalWidth, sh = (src.y2 - src.y1) * img.naturalHeight;
    const scale = Math.min(1, 512 / Math.max(sw, sh));
    const w = Math.max(1, Math.round(sw * scale)), h = Math.max(1, Math.round(sh * scale));
    const probe = document.createElement('canvas');
    probe.width = w; probe.height = h;
    const pctx = probe.getContext('2d', { willReadFrequently: true });
    if (!pctx) return;
    pctx.drawImage(img, sx, sy, sw, sh, 0, 0, w, h);
    setAdj(computeAutoAdjust(pctx.getImageData(0, 0, w, h).data));
  };

  const adjRow = (key: keyof Adjustments, display: string) => (
    <AdjustSlider
      key={key}
      label={display}
      value={adj[key]}
      onCommit={v => setAdj(p => ({ ...p, [key]: v }))}
    />
  );

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <div
      ref={rootRef}
      data-image-editor=""
      role="dialog"
      aria-modal="true"
      aria-label={t('imageEditorModal.header.title')}
      tabIndex={-1}
      className={`fixed inset-0 z-[95] flex items-center justify-center outline-none ${
        // Over a viewer the backdrop is the viewer's own (it stays mounted and keeps dimming the page); alone it fades in.
        handoff ? '' : 'image-editor-fade-in bg-black/90'
      }`}
    >
      <BodyScrollLock />
      {/* Wide enough for the picture at the height the panel gives it, plus the tool column and the canvas padding
          (18rem), never narrower than the tool column needs, never wider than 1400px. A landscape picture hits the
          ceiling; a portrait one gets a panel about its own width. `hero-soft` is what turns this dark panel pale in
          the Light theme, so nothing below branches on the theme. */}
      <div
        ref={panelRef}
        className={`relative w-full max-w-[56rem] h-[95dvh] mx-4 flex flex-col rounded-3xl overflow-hidden shadow-2xl bg-slate-950 hero-panel hero-soft ${
          animatePanel ? 'transition-[max-width] duration-300 ease-out' : ''
        }`}
        style={panelAspect ? { maxWidth: `min(87.5rem, max(49rem, calc((95dvh - 6.25rem) * ${panelAspect.toFixed(3)} + 21rem)))` } : undefined}
      >

        {/* Header: the viewer's, so the panel keeps its header when it changes shape. Title in the display voice, the file
            under it, a scrim instead of a rule, and the same glass Close. */}
        <div className="relative z-10 flex flex-shrink-0 items-center gap-3 bg-gradient-to-b from-black/50 to-transparent px-4 py-3 sm:px-5">
          <div className="min-w-0 flex-1">
            <span className="font-display block truncate text-[0.9375rem] font-semibold tracking-tight text-white">
              {t('imageEditorModal.header.title')}
            </span>
            <span className="mt-0.5 block truncate text-[0.75rem] text-white/50" title={imageName}>{imageName}</span>
          </div>
          <button
            type="button"
            onClick={requestClose}
            aria-label={t('imageEditorModal.header.close')}
            title={t('imageEditorModal.header.close')}
            className={LB_CLOSE_BTN}
          >
            <X className="h-4.5 w-4.5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 min-h-0 flex flex-col sm:flex-row">

          {/* Canvas area */}
          <div ref={containerRef} className={`relative overflow-hidden touch-none flex-1 min-w-0 min-h-0 flex items-center justify-center p-4 sm:p-6 bg-slate-900/50`}>
            {imgError ? (
              <div className="text-center space-y-1">
                <p className={`text-sm text-slate-500`}>{t('imageEditorModal.loadError.failed')}</p>
                <p className={`text-xs text-slate-500`}>{t('imageEditorModal.loadError.retryHint')}</p>
              </div>
            ) : !imgLoaded ? (
              <Loader2 className="w-8 h-8 animate-spin text-slate-500" />
            ) : (
              <canvas
                ref={canvasRef}
                onMouseDown={onMouseDown}
                className="select-none"
                style={{
                  maxWidth: '100%', maxHeight: '100%', cursor: canvasCursorStyle,
                  transform: `translate(${view.x}px, ${view.y}px) scale(${view.s})`,
                }}
              />
            )}
            {imgLoaded && pictureCorner && (hasAdjustments || activeTool === 'adjust') && (
              // Hold to see the picture without the tone adjustments. It rides on the picture's top-left corner, where iOS Photos
              // and Lightroom put it. In the Adjust tool it is always there, dimmed until there is something to compare, so
              // it can be found before it is needed; in the other tools it shows only when there is. Backslash does the same.
              <button
                type="button"
                data-compare-chip=""
                onPointerDown={e => { if (!hasAdjustments) return; e.currentTarget.setPointerCapture?.(e.pointerId); setComparing(true); }}
                onPointerUp={() => setComparing(false)}
                onPointerCancel={() => setComparing(false)}
                onKeyDown={e => { if (hasAdjustments && (e.key === ' ' || e.key === 'Enter')) { e.preventDefault(); setComparing(true); } }}
                onKeyUp={e => { if (e.key === ' ' || e.key === 'Enter') setComparing(false); }}
                onBlur={() => setComparing(false)}
                onContextMenu={e => e.preventDefault()}
                aria-pressed={comparing}
                aria-disabled={!hasAdjustments}
                aria-label={t('imageEditorModal.adjustPanel.compare')}
                title={hasAdjustments ? t('imageEditorModal.adjustPanel.compareHint') : t('imageEditorModal.adjustPanel.compareNothing')}
                style={{ left: pictureCorner.left + 12, top: pictureCorner.top + 12 }}
                className={`on-photo absolute z-10 inline-flex h-9 touch-none select-none items-center gap-1.5 rounded-full px-3 text-[0.8125rem] font-medium
                  ring-1 ring-inset ring-white/10 backdrop-blur-sm outline-none transition focus-visible:ring-2 focus-visible:ring-white/60 ${
                  !hasAdjustments ? 'cursor-default bg-black/30 text-white/90 opacity-50'
                    : comparing ? 'bg-black/60 text-white' : 'bg-black/30 text-white/90 hover:bg-black/50'
                }`}
              >
                <Eye className="h-4 w-4" />{t('imageEditorModal.adjustPanel.original')}
              </button>
            )}
            {view.s > 1 && (
              <button
                type="button"
                onClick={() => setView({ s: 1, x: 0, y: 0 })}
                className="on-photo absolute bottom-3 left-3 h-9 px-3 rounded-full text-[0.8125rem] font-medium bg-black/30 text-white/90 ring-1 ring-inset ring-white/10 backdrop-blur-sm hover:bg-black/50"
              >
                {Math.round(view.s * 100)}%
              </button>
            )}
          </div>

          {/* Side panel */}
          <div className="w-full max-h-[50%] sm:max-h-none sm:w-72 flex-shrink-0 flex flex-col border-t sm:border-t-0 sm:border-l border-slate-800 bg-white/[0.03]">

            {/* Tool selector */}
            <div className={`flex-shrink-0 p-3 border-b border-slate-800`}>
              <div className="grid grid-cols-3 gap-1">
                <button onClick={() => setActiveTool('adjust')} className={toolBtn(activeTool === 'adjust')} title={t('imageEditorModal.tools.adjust')}>
                  <SlidersHorizontal className="w-4 h-4" />{t('imageEditorModal.tools.adjust')}
                </button>
                <button onClick={() => { cancelCrop(); setActiveTool('marks'); }} className={toolBtn(activeTool === 'marks')} title={t('imageEditorModal.tools.marks')}>
                  <Crosshair className="w-4 h-4" />{t('imageEditorModal.tools.marks')}
                </button>
                <button onClick={() => { cancelCrop(); setActiveTool('text'); }} className={toolBtn(activeTool === 'text')} title={t('imageEditorModal.tools.text')}>
                  <Type className="w-4 h-4" />{t('imageEditorModal.tools.text')}
                </button>
              </div>
            </div>

            {/* Tool options */}
            <div className="flex-1 overflow-y-auto p-3 space-y-3 min-h-0">

              {/* ── MARKS ── */}
              {activeTool === 'marks' && (
                <>
                  <p className={HINT}>{t('imageEditorModal.marksPanel.hint')}</p>
                  <button onClick={addMark}
                    className="w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300">
                    <Plus className="w-3.5 h-3.5" />{t('imageEditorModal.marksPanel.add')}
                  </button>

                  {marks.length > 0 && (
                    <div className="space-y-1">
                      {marks.map((m, i) => (
                        <div
                          key={m.id}
                          data-mark-row={m.id}
                          className={`flex min-h-10 items-center gap-1 rounded-xl pl-3 pr-1 transition ${
                            selectedMarkId === m.id ? 'bg-slate-800 ring-1 ring-inset ring-accent-500/30' : 'bg-slate-800/50 hover:bg-slate-800'
                          }`}
                        >
                          <button type="button" onClick={() => setSelectedMarkId(m.id)}
                            className="flex h-10 flex-1 min-w-0 items-center gap-2 text-left text-sm text-slate-200 outline-none">
                            <Crosshair className="w-3.5 h-3.5 flex-shrink-0" style={{ color: m.color }} />
                            <span className="truncate">{m.text.trim() || t('imageEditorModal.marksPanel.untitled', { n: i + 1 })}</span>
                          </button>
                          <button type="button" onClick={() => removeMark(m.id)}
                            title={t('imageEditorModal.marksPanel.remove')} aria-label={t('imageEditorModal.marksPanel.remove')}
                            className="grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg text-slate-400 transition hover:bg-slate-700 hover:text-red-300">
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}
                    </div>
                  )}

                  {selectedMark && (
                    <div className="space-y-3 border-t border-slate-800 pt-3">
                      <div className="flex gap-1">
                        {(['cross', 'corner'] as MarkStyle[]).map(style => (
                          <button key={style} type="button" aria-pressed={selectedMark.style === style}
                            onClick={() => patchMark(selectedMark.id, { style })}
                            className={toggleBtn(selectedMark.style === style)}>
                            {t(style === 'cross' ? 'imageEditorModal.marksPanel.crosshair' : 'imageEditorModal.marksPanel.corner')}
                          </button>
                        ))}
                      </div>

                      <div>
                        <label className={label} htmlFor="mark-label">{t('imageEditorModal.marksPanel.label')}</label>
                        <input id="mark-label" value={selectedMark.text} maxLength={60}
                          onChange={e => patchMark(selectedMark.id, { text: e.target.value })}
                          className={inputCls} />
                      </div>

                      <div>
                        <label className={`flex justify-between items-baseline mb-1 ${FIELD_LABEL}`} htmlFor="mark-size">
                          <span>{t('imageEditorModal.marksPanel.size')}</span>
                          <span className={`${FIELD_VALUE} text-slate-200`}>{(selectedMark.size * 100).toFixed(1)}%</span>
                        </label>
                        <input id="mark-size" type="range" min={MARK_SIZE_MIN} max={MARK_SIZE_MAX} step={0.001} value={selectedMark.size}
                          onChange={e => patchMark(selectedMark.id, { size: +e.target.value })}
                          className="nebulis-range" style={rangeStyle(selectedMark.size, MARK_SIZE_MIN, MARK_SIZE_MAX, false)} />
                      </div>

                      <div>
                        <span className={label}>{t('imageEditorModal.marksPanel.color')}</span>
                        <div className="-mx-1 flex flex-wrap">
                          {MARK_COLORS.map(c => {
                            const chosen = selectedMark.color.toLowerCase() === c.hex;
                            return (
                              <button key={c.key} type="button" aria-pressed={chosen}
                                title={t(`imageEditorModal.marksPanel.colors.${c.key}`)} aria-label={t(`imageEditorModal.marksPanel.colors.${c.key}`)}
                                onClick={() => patchMark(selectedMark.id, { color: c.hex })}
                                className="grid h-9 w-9 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent-500">
                                <span
                                  className={`block h-6 w-6 rounded-full transition ${chosen ? 'ring-2 ring-slate-100' : 'ring-1 ring-slate-700'}`}
                                  style={{ backgroundColor: c.hex }} />
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    </div>
                  )}
                </>
              )}

              {/* ── TEXT ── */}
              {activeTool === 'text' && (
                <>
                  {/* Saved watermarks. Selecting one puts it back on the picture at its saved spot and size. */}
                  <div className={`border-b pb-3 border-slate-800`}>
                    <div className="mb-2">
                      <span className={FIELD_LABEL}>
                        {t('imageEditorModal.presets.watermarks')}
                      </span>
                    </div>

                    {!selectedLayer && (
                      <p className={`mb-1 ${HINT}`}>
                        {t('imageEditorModal.presets.selectTextHint')}
                      </p>
                    )}
                    {presets.length >= MAX_WATERMARK_PRESETS && (
                      <p className={`mb-1 ${HINT}`}>
                        {t('imageEditorModal.presets.maxReached', { count: MAX_WATERMARK_PRESETS })}
                      </p>
                    )}

                    {presetError && !showSavePreset && (
                      <p className="text-[0.625rem] text-red-400 mb-1" role="alert">{presetError}</p>
                    )}

                    {presetsLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin text-slate-500 mx-auto" />
                    ) : presetsQueryError ? (
                      <p className="text-[0.625rem] text-red-400">{t('imageEditorModal.presets.loadFailed')}</p>
                    ) : presets.length === 0 ? (
                      <p className={HINT}>
                        {t('imageEditorModal.presets.empty')}
                      </p>
                    ) : (
                      <div className="space-y-1">
                        {presets.map(p => (
                          <div
                            key={p.id}
                            data-watermark-preset={p.id}
                            className={`rounded-xl ${
                              selectedLayer?.sourcePresetId === p.id
                                ? 'bg-slate-800 ring-1 ring-inset ring-accent-500/30'
                                : 'bg-slate-800/50'
                            }`}
                          >
                            {renamingId === p.id ? (
                              <div className="flex items-center gap-1 px-2 py-1">
                                <input
                                  value={renameDraft}
                                  onChange={e => setRenameDraft(e.target.value)}
                                  onKeyDown={e => {
                                    if (e.key === 'Enter') commitRename();
                                    if (e.key === 'Escape') cancelRename();
                                  }}
                                  aria-label={t('imageEditorModal.presets.renameTitle')}
                                  maxLength={MAX_WATERMARK_NAME}
                                  className={`flex-1 min-w-0 h-9 px-2.5 rounded-xl text-sm border bg-slate-800/70 border-slate-700 text-slate-200 outline-none focus:border-accent-500/40 focus:ring-2 focus:ring-accent-500/30`}
                                  autoFocus
                                />
                                <button onClick={commitRename} disabled={presetBusy} title={t('imageEditorModal.presets.renameSave')} aria-label={t('imageEditorModal.presets.renameSave')}
                                  className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg transition hover:bg-slate-700 text-accent-400`}>
                                  <Check className="w-4 h-4" />
                                </button>
                                <button onClick={cancelRename} title={t('imageEditorModal.presets.cancel')} aria-label={t('imageEditorModal.presets.cancel')}
                                  className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg transition hover:bg-slate-700 text-slate-400`}>
                                  <X className="w-4 h-4" />
                                </button>
                              </div>
                            ) : confirmDeleteId === p.id ? (
                              <div className="px-2 py-1 space-y-1">
                                <p className={`text-[0.625rem] text-slate-400`}>
                                  {t('imageEditorModal.presets.deleteConfirm', { name: p.name })}
                                </p>
                                <div className="flex gap-1">
                                  <button onClick={() => deletePreset(p.id)} disabled={presetBusy} data-watermark-delete-confirm=""
                                    className="flex-1 h-9 px-2 rounded-xl text-[0.8125rem] font-medium bg-red-500 text-white hover:bg-red-600 disabled:opacity-40 transition">
                                    {t('imageEditorModal.presets.deleteConfirmLabel')}
                                  </button>
                                  <button onClick={() => setConfirmDeleteId(null)}
                                    className={`flex-1 h-9 px-2 rounded-xl text-[0.8125rem] font-medium transition bg-slate-700 text-slate-200 hover:bg-slate-600`}>
                                    {t('imageEditorModal.presets.cancel')}
                                  </button>
                                </div>
                              </div>
                            ) : (
                              <div className="flex min-h-10 items-center gap-1 px-2.5 py-1">
                                <button
                                  onClick={() => applyPreset(p)}
                                  disabled={!imgLoaded || presetBusy}
                                  aria-label={p.name}
                                  title={t('imageEditorModal.presets.applyTitle')}
                                  className={`flex-1 min-w-0 text-left disabled:opacity-40 transition text-slate-300`}
                                >
                                  <span className="block truncate text-sm">{p.name}</span>
                                  <span className={`block truncate text-[0.6875rem] text-slate-500`}>
                                    {p.text.split('\n')[0]}
                                  </span>
                                </button>
                                <button onClick={() => startRename(p)} title={t('imageEditorModal.presets.renameTitle')}
                                  aria-label={`${t('imageEditorModal.presets.renameTitle')}: ${p.name}`}
                                  className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg transition hover:bg-slate-700 text-slate-400`}>
                                  <Pencil className="w-4 h-4" />
                                </button>
                                <button onClick={() => { setConfirmDeleteId(p.id); setPresetError(''); }} title={t('imageEditorModal.presets.deleteTitle')}
                                  aria-label={`${t('imageEditorModal.presets.deleteTitle')}: ${p.name}`}
                                  className={`grid h-9 w-9 flex-shrink-0 place-items-center rounded-lg transition text-red-400 hover:bg-slate-700`}>
                                  <Trash2 className="w-4 h-4" />
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                      </div>
                    )}

                    {selectedSourcePreset && (
                      <button onClick={updatePresetFromSelection} disabled={presetBusy}
                        className={`mt-2 w-full flex items-center justify-center gap-1.5 h-9 px-2 rounded-xl text-[0.8125rem] font-medium transition disabled:opacity-40 bg-slate-800 text-slate-300 hover:bg-slate-700`}>
                        <Save className="w-4 h-4" />
                        {t('imageEditorModal.presets.updateNamed', { name: selectedSourcePreset.name })}
                      </button>
                    )}
                  </div>

                  <div className="space-y-1">
                    <button onClick={addText} className="w-full flex items-center gap-2 h-10 px-3 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300">
                      <Plus className="w-3.5 h-3.5 text-slate-400" />{t('imageEditorModal.textPanel.addText')}
                    </button>
                    <button onClick={addWatermark} className="w-full flex items-center gap-2 h-10 px-3 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300">
                      <Stamp className="w-3.5 h-3.5 text-slate-400" />{t('imageEditorModal.selectPanel.addWatermark')}
                    </button>
                  </div>
                  {textLayers.length > 0 && (
                    <div className="space-y-1">
                      <p className={FIELD_LABEL}>{t('imageEditorModal.selectPanel.textLayers')}</p>
                      {textLayers.map(l => (
                        <button key={l.id} data-text-layer={l.id} onClick={() => { setSelectedId(l.id); loadLayerIntoSidebar(l); }}
                          className={`w-full flex min-h-10 items-center gap-2 px-3 rounded-xl text-sm transition ${
                            l.id === selectedId
                              ? 'bg-slate-800 text-slate-100 ring-1 ring-inset ring-accent-500/30'
                              : 'hover:bg-slate-800 text-slate-400'
                          }`}
                        >
                          <span className="w-3 h-3 rounded-full flex-shrink-0 border border-slate-600" style={{ backgroundColor: l.color }} />
                          <span className="truncate flex-1 text-left">{(l.text || t('imageEditorModal.selectPanel.emptyLayerLabel')).replace(/\n/g, ' ')}</span>
                        </button>
                      ))}
                    </div>
                  )}
                  {textLayers.length > 0 && (
                    <p className={HINT}>
                      {t('imageEditorModal.selectPanel.hint')}
                    </p>
                  )}

                  {/* Saving the watermark sits right under the text layers, where it is seen, and not in the footer: the
                      footer holds only the picture's own save, so the text controls keep the room. */}
                {textLayers.length > 0 && (
                  // The box frames the name form while it is open. Closed, the button stands alone: a button inside a
                  // bordered box read as a button inside a button.
                  <div className={`space-y-1.5 ${showSavePreset ? 'rounded-xl border p-2 border-slate-800 bg-slate-950/50' : ''}`}>
                    {showSavePreset ? (
                      <>
                        <input
                          value={savePresetName}
                          onChange={e => {
                            setSavePresetName(e.target.value);
                            setReplaceTarget(null);
                            setPresetError('');
                          }}
                          onKeyDown={e => {
                            if (e.key === 'Enter') saveAsPreset();
                            if (e.key === 'Escape') {
                              setShowSavePreset(false);
                              setSavePresetName('');
                              setReplaceTarget(null);
                            }
                          }}
                          placeholder={t('imageEditorModal.presets.namePlaceholder')}
                          aria-label={t('imageEditorModal.presets.namePlaceholder')}
                          maxLength={MAX_WATERMARK_NAME}
                          className={`w-full h-10 px-3 rounded-xl text-sm border bg-slate-800/70 border-slate-700 text-slate-200 placeholder-slate-500 outline-none transition focus:border-accent-500/40 focus:ring-2 focus:ring-accent-500/30`}
                          autoFocus
                        />
                        <div className="flex gap-1">
                          <button onClick={saveAsPreset} data-watermark-save-submit=""
                            disabled={!normalizePresetName(savePresetName) || !selectedLayer || presetBusy || presetsLoading || presetsQueryError}
                            className="flex-1 h-10 px-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover disabled:opacity-40 disabled:cursor-not-allowed transition">
                            {replaceTarget ? t('imageEditorModal.presets.replaceLabel') : t('imageEditorModal.presets.saveSubmit')}
                          </button>
                          <button
                            onClick={() => { setShowSavePreset(false); setSavePresetName(''); setReplaceTarget(null); }}
                            title={t('imageEditorModal.presets.cancel')}
                            aria-label={t('imageEditorModal.presets.cancel')}
                            className={`grid h-10 w-10 place-items-center rounded-xl transition bg-slate-800 text-slate-400 hover:bg-slate-700`}>
                            <X className="w-3.5 h-3.5" />
                          </button>
                        </div>
                        {replaceTarget && (
                          <p className="text-[0.6875rem] text-accent-400">
                            {t('imageEditorModal.presets.replaceWarning', { name: replaceTarget.name })}
                          </p>
                        )}
                        {presetError && <p className="text-[0.625rem] text-red-400" role="alert">{presetError}</p>}
                      </>
                    ) : (
                      <button
                        onClick={() => {
                          setShowSavePreset(true);
                          setSavePresetName('');
                          setReplaceTarget(null);
                          setPresetError('');
                        }}
                        data-watermark-save-toggle=""
                        disabled={!selectedLayer || presetBusy || presetsLoading || presetsQueryError}
                        title={t('imageEditorModal.presets.saveCurrent')}
                        className={`w-full flex items-center justify-center gap-1.5 h-10 px-2 rounded-xl text-sm font-medium transition disabled:opacity-40 disabled:cursor-not-allowed bg-slate-800 text-slate-300 hover:bg-slate-700`}>
                        <Plus className="w-3.5 h-3.5" />
                        {t('imageEditorModal.presets.saveCurrent')}
                      </button>
                    )}
                    {presetError && !showSavePreset && (
                      <p className="text-[0.625rem] text-red-400" role="alert">{presetError}</p>
                    )}
                  </div>
                )}

                  {selectedId ? (
                    <>
                  <div>
                    <label className={label}>{t('imageEditorModal.textPanel.content')}</label>
                    <textarea value={tText} onChange={e => setTText(e.target.value)}
                      placeholder={t('imageEditorModal.textPanel.contentPlaceholder')} rows={2}
                      className={`${inputBase} py-2 resize-none`}
                    />
                  </div>

                  <div>
                    <label className={label}>{t('imageEditorModal.textPanel.font')}</label>
                    <Select value={tFont} onChange={e => setTFont(e.target.value)} isDark>
                      {FONTS.map(f => <option key={f.value} value={f.value}>{t(f.labelKey)}</option>)}
                    </Select>
                  </div>

                  <div>
                    <label className={label}>{t('imageEditorModal.textPanel.size')}</label>
                    <div className="flex items-center gap-2">
                      <button onClick={() => setTSize(s => Math.max(8, s - 4))} aria-label={t('imageEditorModal.textPanel.smaller')} className={`h-10 w-10 rounded-xl text-lg font-bold flex items-center justify-center transition bg-slate-800 hover:bg-slate-700 text-slate-300`}>−</button>
                      <span className={`flex-1 text-center text-sm tabular-nums font-medium text-slate-200`}>{t('imageEditorModal.textPanel.sizeValue', { size: tSize })}</span>
                      <button onClick={() => setTSize(s => Math.min(250, s + 4))} aria-label={t('imageEditorModal.textPanel.larger')} className={`h-10 w-10 rounded-xl text-lg font-bold flex items-center justify-center transition bg-slate-800 hover:bg-slate-700 text-slate-300`}>+</button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="text-angle" className={`flex justify-between items-baseline mb-1 ${FIELD_LABEL}`}>
                      <span>{t('imageEditorModal.textPanel.angle')}</span>
                      <span className="tabular-nums">{tAngle > 0 ? `+${tAngle}` : tAngle}°</span>
                    </label>
                    <input id="text-angle" type="range" min={-90} max={90} value={tAngle} onChange={e => setTAngle(+e.target.value)} className="nebulis-range" style={rangeStyle(tAngle, -90, 90, true)} />
                  </div>

                  <div>
                    <label className={label}>{t('imageEditorModal.textPanel.color')}</label>
                    <div className="flex items-center gap-2">
                      <input type="color" value={tColor} onChange={e => setTColor(e.target.value)} aria-label={t('imageEditorModal.textPanel.color')} className="h-9 w-9 rounded-xl cursor-pointer border-0 bg-transparent" />
                      <span className={`text-xs font-mono text-slate-400`}>{tColor}</span>
                      <div className="flex ml-auto">
                        {['#ffffff', '#000000', '#facc15', '#f87171'].map(c => (
                          <button key={c} onClick={() => setTColor(c)} title={c} aria-label={c} aria-pressed={tColor === c}
                            className="grid h-9 w-9 place-items-center rounded-full outline-none focus-visible:ring-2 focus-visible:ring-accent-500">
                            <span className={`block h-5 w-5 rounded-full border-2 transition ${tColor === c ? 'border-accent-500' : 'border-slate-600'}`}
                              style={{ backgroundColor: c }} />
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>

                  <div>
                    <label className={label}>{t('imageEditorModal.textPanel.styleAndAlign')}</label>
                    <div className="flex gap-1">
                      <button onClick={() => setTBold(b => !b)} aria-pressed={tBold} aria-label={t('imageEditorModal.textPanel.bold')} className={`${toggleBtn(tBold)} font-bold`}>B</button>
                      <button onClick={() => setTItalic(i => !i)} aria-pressed={tItalic} aria-label={t('imageEditorModal.textPanel.italic')} className={`${toggleBtn(tItalic)} italic`}>I</button>
                      <button onClick={() => setTAlign('left')} aria-pressed={tAlign === 'left'} aria-label={t('imageEditorModal.textPanel.alignLeft')}   className={toggleBtn(tAlign === 'left')}><AlignLeft   className="w-4 h-4" /></button>
                      <button onClick={() => setTAlign('center')} aria-pressed={tAlign === 'center'} aria-label={t('imageEditorModal.textPanel.alignCenter')} className={toggleBtn(tAlign === 'center')}><AlignCenter className="w-4 h-4" /></button>
                      <button onClick={() => setTAlign('right')} aria-pressed={tAlign === 'right'} aria-label={t('imageEditorModal.textPanel.alignRight')}  className={toggleBtn(tAlign === 'right')}><AlignRight  className="w-4 h-4" /></button>
                    </div>
                  </div>

                  <div>
                    <label htmlFor="text-opacity" className={`flex justify-between items-baseline mb-1 ${FIELD_LABEL}`}>
                      <span>{t('imageEditorModal.textPanel.opacity')}</span><span className="tabular-nums">{tOpacity}%</span>
                    </label>
                    <input id="text-opacity" type="range" min={10} max={100} value={tOpacity} onChange={e => setTOpacity(+e.target.value)} className="nebulis-range" style={rangeStyle(tOpacity, 10, 100, false)} />
                  </div>

                  {selectedId && (
                    <button onClick={() => { setTextLayers(prev => prev.filter(l => l.id !== selectedId)); setSelectedId(null); }}
                      className="w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-medium text-red-300 ring-1 ring-inset ring-red-500/30 hover:bg-red-500/10 transition"
                    >
                      <Trash2 className="w-3.5 h-3.5" />{t('imageEditorModal.textPanel.deleteSelectedText')}
                    </button>
                  )}
                    </>
                  ) : (
                    <p className={HINT}>
                      {t('imageEditorModal.textPanel.noSelection')}
                    </p>
                  )}
                </>
              )}

              {/* ── CROP ── */}
              {/* ── ADJUST ── */}
              {cropMode && (
                <>
                  <p className={`text-xs text-slate-500`}>
                    {t('imageEditorModal.cropPanel.hint')}
                  </p>
                  {cropDraft && (
                    <button onClick={confirmCrop}
                      className="w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover transition">
                      <Check className="w-3.5 h-3.5" />{t('imageEditorModal.cropPanel.applyCrop')}
                    </button>
                  )}
                  <button onClick={cancelCrop}
                    className={`w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300`}>
                    <X className="w-3.5 h-3.5" />{t('imageEditorModal.cropPanel.cancel')}
                  </button>
                </>
              )}

              {activeTool === 'adjust' && !cropMode && (
                <>
                  <button onClick={autoAdjust} title={t('imageEditorModal.adjustPanel.autoHint')}
                    className="w-full flex items-center justify-center gap-1.5 h-10 rounded-xl text-sm font-medium transition-colors bg-slate-800/70 text-slate-200 hover:bg-slate-800">
                    <Wand2 className="w-3.5 h-3.5 text-accent-400" />{t('imageEditorModal.adjustPanel.auto')}
                  </button>
                  {adjRow('brightness', t('imageEditorModal.adjustPanel.brightness'))}
                  {adjRow('contrast',   t('imageEditorModal.adjustPanel.contrast'))}
                  {adjRow('saturation', t('imageEditorModal.adjustPanel.saturation'))}

                  <div>
                    <p className={`mb-2 ${FIELD_LABEL}`}>{t('imageEditorModal.tools.crop')}</p>
                    <div className="flex gap-1">
                      <button onClick={() => setCropping(true)}
                        className={`flex-1 flex items-center justify-center gap-1.5 h-10 px-2 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300`}>
                        <Crop className="w-3.5 h-3.5" />{appliedCrop ? t('imageEditorModal.cropPanel.cropApplied') : t('imageEditorModal.tools.crop')}
                      </button>
                      {appliedCrop && (
                        <button onClick={resetCrop} title={t('imageEditorModal.cropPanel.resetCrop')} aria-label={t('imageEditorModal.cropPanel.resetCrop')}
                          className={`flex items-center justify-center h-10 px-2.5 rounded-xl text-sm transition bg-slate-800 hover:bg-slate-700 text-slate-300`}>
                          <RotateCcw className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>

                  <div>
                    <p className={`flex justify-between items-baseline mb-2 ${FIELD_LABEL}`}>
                      <span>{t('imageEditorModal.adjustPanel.rotate')}</span>
                      {rotation !== 0 && <span className="tabular-nums">{rotation}°</span>}
                    </p>
                    <div className="flex gap-1">
                      <button onClick={() => rotateBy(-90)}
                        className={`flex-1 flex items-center justify-center gap-1.5 h-10 px-2 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300`}
                      >
                        <RotateCcw className="w-3.5 h-3.5" />{t('imageEditorModal.adjustPanel.left')}
                      </button>
                      <button onClick={() => rotateBy(90)}
                        className={`flex-1 flex items-center justify-center gap-1.5 h-10 px-2 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300`}
                      >
                        <RotateCw className="w-3.5 h-3.5" />{t('imageEditorModal.adjustPanel.right')}
                      </button>
                    </div>
                  </div>

                  <div>
                    <p className={`mb-2 ${FIELD_LABEL}`}>{t('imageEditorModal.adjustPanel.flip')}</p>
                    <div className="flex gap-1">
                      <button onClick={() => setFlipH(f => !f)}
                        className={`flex-1 flex items-center justify-center gap-1.5 h-10 px-2 rounded-xl text-sm font-medium transition ${
                          flipH
                            ? 'bg-accent-500/20 text-accent-400'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                        }`}
                      >
                        <FlipHorizontal2 className="w-3.5 h-3.5" />{t('imageEditorModal.adjustPanel.horizontal')}
                      </button>
                      <button onClick={() => setFlipV(f => !f)}
                        className={`flex-1 flex items-center justify-center gap-1.5 h-10 px-2 rounded-xl text-sm font-medium transition ${
                          flipV
                            ? 'bg-accent-500/20 text-accent-400'
                            : 'bg-slate-800 hover:bg-slate-700 text-slate-300'
                        }`}
                      >
                        <FlipVertical2 className="w-3.5 h-3.5" />{t('imageEditorModal.adjustPanel.vertical')}
                      </button>
                    </div>
                  </div>

                  {(adj.brightness !== 0 || adj.contrast !== 0 || adj.saturation !== 0 || flipH || flipV || rotation !== 0) && (
                    <button onClick={() => { setAdj({ brightness: 0, contrast: 0, saturation: 0 }); setFlipH(false); setFlipV(false); setRotation(0); }}
                      className={`w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-medium transition bg-slate-800 hover:bg-slate-700 text-slate-300`}>
                      <RotateCcw className="w-3.5 h-3.5" />{t('imageEditorModal.adjustPanel.resetAll')}
                    </button>
                  )}
                </>
              )}
            </div>

            {/* Save */}
            <div className={`flex-shrink-0 p-3 border-t space-y-2 border-slate-800`}>
              {/* The title names a copy, so it exists only when that is what this save
                  makes. An overwrite keeps the picture's own name. */}
              {titleUsed && !overwriteTarget && (
                <div>
                  <input type="text" value={saveTitle} onChange={e => setSaveTitle(e.target.value)}
                    aria-label={t('imageEditorModal.save.title')} title={t('imageEditorModal.save.title')} spellCheck={false}
                    className={inputCls} />
                  <p className={`mt-0.5 ${HINT}`}>{t('imageEditorModal.save.titleHint')}</p>
                </div>
              )}
              {saveError && <p className="text-xs text-red-400">{saveError}</p>}

              {askLinkedReplace && (
                <div role="alertdialog" aria-label={t('imageEditorModal.save.linkedConfirmBody')}
                  className={`rounded-xl border px-3 py-2.5 space-y-2 border-accent-500/40 bg-accent-500/10`}>
                  <p className={`text-xs text-accent-300`}>{t('imageEditorModal.save.linkedConfirmBody')}</p>
                  <div className="flex gap-2">
                    <button onClick={() => handleSave('overwrite', true)} disabled={saving}
                      className="flex-1 h-10 px-2 rounded-xl text-sm font-medium bg-action text-action-ink hover:bg-action-hover disabled:opacity-50 transition">
                      {t('imageEditorModal.save.linkedConfirmYes')}
                    </button>
                    <button onClick={() => setAskLinkedReplace(false)} disabled={saving}
                      className={`flex-1 h-10 px-2 rounded-xl text-sm font-medium transition disabled:opacity-50 bg-slate-800 text-slate-300 hover:bg-slate-700`}>
                      {t('imageEditorModal.save.linkedConfirmNo')}
                    </button>
                  </div>
                </div>
              )}

              {overwriteTarget && (
                <button onClick={() => handleSave('overwrite')} disabled={saving || !imgLoaded}
                  className="w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-semibold bg-action text-action-ink hover:bg-action-hover disabled:opacity-50 disabled:cursor-not-allowed transition"
                >
                  {savingMode === 'overwrite' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {savingMode === 'overwrite' ? t('imageEditorModal.save.saving') : t('imageEditorModal.save.save')}
                </button>
              )}

              {!overwriteTarget && (
                <button onClick={() => handleSave('new')} disabled={saving || !imgLoaded}
                  className="w-full flex items-center justify-center gap-2 h-10 px-3 rounded-xl text-sm font-semibold bg-action text-action-ink hover:bg-action-hover disabled:opacity-50 disabled:cursor-not-allowed transition"
                >
                  {savingMode === 'new' ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                  {savingMode === 'new' ? t('imageEditorModal.save.saving') : t('imageEditorModal.save.saveAsCopy')}
                </button>
              )}

              <p className={`text-center ${HINT}`}>
                {overwriteTarget
                  ? sourceKind === 'telescope'
                    ? t('imageEditorModal.save.footerOverwriteTelescope')
                    : t('imageEditorModal.save.footerOverwriteProcessed')
                  : sourceKind === 'telescope' ? t('imageEditorModal.save.footerNewTelescope') : t('imageEditorModal.save.footerNewProcessed')}
              </p>
            </div>

          </div>
        </div>
        {/* The same hairline the viewer draws round its panel, over the content so it is never covered. */}
        <div className="hero-ring pointer-events-none absolute inset-0 rounded-3xl" />
      </div>
    </div>
  );
}
