/**
 * Where everything goes on a shared picture. Pure: no canvas, no text measuring.
 *
 * The Mac app draws the same four layouts from a copy of these rules (`PictureShareLayout.swift`). Change one, change
 * the other, then run `npx tsx scripts/gen-picture-share-golden.ts`, which writes the expected numbers both test
 * suites compare against.
 *
 * Sizes are in units of a 1080 pixel short side, so a layout looks the same on a phone post and on an A3 print.
 */
export const SHARE_LAYOUTS = ['caption', 'print', 'details', 'clean'] as const;
export type ShareLayout = (typeof SHARE_LAYOUTS)[number];

export const SHARE_SIZES = ['original', 'post', 'story', 'square', 'tenByEight', 'a4', 'a3'] as const;
export type ShareSize = (typeof SHARE_SIZES)[number];

export interface Dim { width: number; height: number }
export interface Box { x: number; y: number; width: number; height: number }

/** `original` has no size of its own: the picture keeps every pixel and any border is added around it. */
const FIXED: Record<Exclude<ShareSize, 'original'>, Dim> = {
  post: { width: 1080, height: 1350 },
  story: { width: 1080, height: 1920 },
  square: { width: 1080, height: 1080 },
  tenByEight: { width: 3000, height: 2400 },
  a4: { width: 3508, height: 2480 },
  a3: { width: 4961, height: 3508 },
};

export const PRINT_DPI = 300;
export const isPaper = (size: ShareSize) => size === 'tenByEight' || size === 'a4' || size === 'a3';

/** The layout a size opens with, until the person picks another for it. */
export const DEFAULT_LAYOUT: Record<ShareSize, ShareLayout> = {
  original: 'clean', post: 'caption', story: 'caption', square: 'details', tenByEight: 'print', a4: 'print', a3: 'print',
};

/** Font size and line height of each line of text. */
export const TYPE = {
  caption: { title: [96, 116], subtitle: [46, 62], facts: [40, 54] },
  print: { title: [76, 94], subtitle: [44, 60], facts: [38, 52] },
  details: { title: [88, 108], subtitle: [44, 60], label: [36, 46], value: [50, 66] },
} as const;

/** From the top of a line to its baseline, as a share of the line height. */
export const BASELINE = 0.76;
export const CAPTION_PAD = 72;
export const DETAILS_PAD = 72;
export const DETAILS_ROW_GAP = 24;
export const BRAND_SIZE = 44;
const PRINT_MAT = 84;

export interface ShareText {
  hasTitle: boolean;
  hasSubtitle: boolean;
  /** Lines the joined facts wrap to (caption, print). */
  factLines: number;
  /** Facts shown one by one (details). */
  factCount: number;
}

export interface ShareGeometry {
  canvas: Dim;
  /** Pixels per unit. */
  unit: number;
  picture: Box;
  /** Where the text starts and how wide it may be. */
  text: Box;
  /** Top of the dark fade behind a caption; null when there is none. */
  fadeTop: number | null;
  columns: number;
}

/** The fixed size turned to the picture's own orientation on paper; screens keep theirs. */
export function canvasSize(size: ShareSize, source: Dim): Dim | null {
  if (size === 'original') return null;
  const d = FIXED[size];
  return isPaper(size) && source.height > source.width ? { width: d.height, height: d.width } : d;
}

export function shareGeometry(layout: ShareLayout, size: ShareSize, source: Dim, text: ShareText): ShareGeometry {
  const fixed = canvasSize(size, source);
  const base = fixed ?? source;
  const u = Math.min(base.width, base.height) / 1080;
  const w = base.width, h = base.height;
  const whole = { x: 0, y: 0, width: w, height: h };
  const none = { x: 0, y: h, width: w, height: 0 };

  if (layout === 'clean') return { canvas: base, unit: u, picture: whole, text: none, fadeTop: null, columns: 0 };

  if (layout === 'caption') {
    const t = TYPE.caption;
    const block = ((text.hasTitle ? t.title[1] : 0) + (text.hasSubtitle ? t.subtitle[1] : 0) + text.factLines * t.facts[1]) * u;
    const pad = CAPTION_PAD * u;
    const box = { x: pad, y: h - pad - block, width: w - pad * 2, height: block };
    return { canvas: base, unit: u, picture: whole, text: box, fadeTop: block > 0 ? Math.max(0, h - (block + pad) * 1.9) : null, columns: 0 };
  }

  if (layout === 'print') {
    const t = TYPE.print;
    const lines = (text.hasTitle ? t.title[1] : 0) + (text.hasSubtitle ? t.subtitle[1] : 0) + text.factLines * t.facts[1];
    const mat = PRINT_MAT * u;
    const top = lines > 0 ? 52 * u : 0;
    const below = lines > 0 ? top + (lines + 62) * u : mat;
    const picture = fixed
      ? { x: mat, y: mat, width: w - mat * 2, height: h - mat - below }
      : { x: mat, y: mat, width: w, height: h };
    const canvas = fixed ?? { width: Math.round(w + mat * 2), height: Math.round(h + mat + below) };
    return {
      canvas, unit: u, picture, fadeTop: null, columns: 0,
      text: { x: mat, y: mat + picture.height + top, width: picture.width, height: lines * u },
    };
  }

  const t = TYPE.details;
  const columns = w / u >= 1300 ? 4 : 2;
  const rows = Math.ceil(text.factCount / columns);
  const grid = rows > 0 ? 32 + rows * (t.label[1] + t.value[1]) + (rows - 1) * DETAILS_ROW_GAP : 0;
  const lines = (text.hasTitle ? t.title[1] : 0) + (text.hasSubtitle ? t.subtitle[1] : 0) + grid;
  const block = lines > 0 ? (56 + lines + 64) * u : 0;
  const pad = DETAILS_PAD * u;
  const picture = { x: 0, y: 0, width: w, height: fixed ? h - block : h };
  return {
    canvas: fixed ?? { width: w, height: Math.round(h + block) },
    unit: u, picture, fadeTop: null, columns,
    text: { x: pad, y: picture.height + 56 * u, width: w - pad * 2, height: lines * u },
  };
}

/** The part of the source that fills `frame` without stretching. `focus` (0 to 1 each way) says which part stays when some must go. */
export function coverCrop(source: Dim, frame: Dim, focus: { x: number; y: number }): Box {
  const scale = Math.max(frame.width / source.width, frame.height / source.height);
  const width = frame.width / scale, height = frame.height / scale;
  const at = (n: number) => Math.min(1, Math.max(0, n));
  return { x: (source.width - width) * at(focus.x), y: (source.height - height) * at(focus.y), width, height };
}

/** Joins facts into at most `maxLines` lines, breaking only between facts. What does not fit is left off the end. */
export function wrapFacts(facts: string[], fits: (line: string) => boolean, maxLines = 3): string[] {
  const lines: string[] = [];
  for (const fact of facts) {
    const last = lines[lines.length - 1];
    if (last !== undefined && fits(`${last} · ${fact}`)) lines[lines.length - 1] = `${last} · ${fact}`;
    else if (lines.length < maxLines) lines.push(fact);
    else break;
  }
  return lines;
}
