import type { MediaItem } from '../../lib/api/library';

/** Minimum tile width in px: the grid packs as many tiles as fit at this width. */
export type TileSize = number;

export const TILE_MIN = 110;
export const TILE_MAX = 320;
export const TILE_STEP = 10;
export const TILE_DEFAULT = 200;
/** The compact size the "All" tab uses for sub-frames and FITS files: wide enough for the night's date in the
 *  corner (TILE_DATE_FROM), which is the one thing that tells two stacks of the same target apart. */
export const TILE_COMPACT = 150;
/** From this width a tile has room for its date in the corner beside the format tag. */
export const TILE_DATE_FROM = 150;
/** From this width tiles switch from square to 4:3 so a wide picture isn't cropped hard. */
export const TILE_WIDE_FROM = 220;

/** How many pictures the flat All grid opens with, and how many more each press adds. A phone's two columns make a row
 *  half as wide, so it starts with fewer. */
export const FIRST_PICTURES = { phone: 12, wide: 24 } as const;
export const MORE_PICTURES = 48;

/** The columns of a picture grid. A phone is a few pixels short of two default tiles, which made every picture a full
 *  row of its own; up to the default size two always fit. A larger size is a choice for bigger pictures and keeps it. */
export function gridColumns(size: TileSize): string {
  const min = size <= TILE_DEFAULT ? `min(${size}px, calc(50% - 4px))` : `min(${size}px, 100%)`;
  return `repeat(auto-fill, minmax(${min}, 1fr))`;
}

/** A finished picture is what the object is for, so it is drawn at about twice the size of a grid tile, and the same
 *  slider scales it. */
const FINISHED_SCALE = 2.1;

/** The columns of the Processed tab. Few pictures widen to fill the row; `grouped` ones keep one size across groups. */
export function finishedColumns(size: TileSize, grouped: boolean): string {
  return `repeat(${grouped ? 'auto-fill' : 'auto-fit'}, minmax(min(${Math.round(size * FINISHED_SCALE)}px, 100%), 1fr))`;
}

/** Sizes saved before the slider, when the choice was S / M / L. */
const LEGACY_SIZES: Record<string, number> = { small: 120, medium: 170, large: 260 };

/** Reads a stored tile size, accepting the old S/M/L names, or null when it isn't usable. */
export function parseTileSize(raw: string | null): TileSize | null {
  if (raw == null) return null;
  if (raw in LEGACY_SIZES) return LEGACY_SIZES[raw];
  const n = Number(raw);
  return Number.isFinite(n) && n >= TILE_MIN && n <= TILE_MAX ? n : null;
}

/** True when the item opens in the image viewer (rather than downloading or playing). */
export function opensInViewer(item: MediaItem): boolean {
  if (item.kind === 'project' || item.kind === 'video') return false;
  return item.previewable && (item.isImage || item.isFits);
}

/** A telescope item is never a sub-frame (those are their own kind), so a FITS here is a stack or integration, which
 *  can be a finished picture. */
export function canMarkAsProcessed(item: MediaItem): boolean {
  return item.kind === 'telescope' && (item.isImage || item.isFits) && !!item.date;
}

/** A processed file the viewer cannot open (XISF, PSD...) has no Delete of its own, since that button lives in the
 *  viewer, so its tile carries one. */
export function canDeleteFromTile(item: MediaItem): boolean {
  return item.kind === 'processed' && !!item.recordId && !opensInViewer(item);
}

/** An XISF or PSD result has no picture to move back to a night, so it is left out. */
export function isFinishedPicture(item: MediaItem): boolean {
  return item.kind === 'processed' && item.processed?.source !== 'nebulis-stack';
}

export function canUnmarkAsProcessed(item: MediaItem): boolean {
  return isFinishedPicture(item) && (item.isImage || item.isFits) && !!item.recordId && !!item.date;
}
