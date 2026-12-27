/** Draws a shared picture on a canvas. The Mac's `PictureShareRenderer` draws the same thing with Core Graphics. */
import {
  BASELINE, BRAND_SIZE, DETAILS_ROW_GAP, PRINT_DPI, TYPE, coverCrop, isPaper, shareGeometry, wrapFacts,
  type Dim, type ShareGeometry,
} from './pictureShareLayout';
import type { ShareCard } from './pictureShareCard';
import { canvasToBlob } from './catalogWallPoster';

const DISPLAY = "'Space Grotesk', 'Inter', system-ui, sans-serif";
const BODY = "'Inter', system-ui, sans-serif";
const AMBER = '#F59E0B';
const CARD = '#0F1426';
const CARD_LABEL = '#9EBAE6';
const PAPER = '#F6F4EF';
const INK = '27, 27, 27';
const WHITE = '255, 255, 255';

/** Safari refuses a canvas above 16.7 megapixels, and an A3 sheet at 300 dpi is 17.4. */
const MAX_CANVAS_PIXELS = 16_000_000;

interface Font { weight: number; size: number; family: string }
const display = (size: number): Font => ({ weight: 700, size, family: DISPLAY });
const body = (size: number, weight = 400): Font => ({ weight, size, family: BODY });
const css = (f: Font) => `${f.weight} ${f.size}px ${f.family}`;

type Ctx = CanvasRenderingContext2D;
export type SharePicture = ImageBitmap | HTMLCanvasElement;

function widthOf(ctx: Ctx, text: string, font: Font): number {
  ctx.font = css(font);
  return ctx.measureText(text).width;
}

/** Joined facts, broken into the lines a caption or a print has room for. */
function factLines(ctx: Ctx, card: ShareCard, source: Dim): string[] {
  if (card.layout !== 'caption' && card.layout !== 'print') return [];
  const g = shareGeometry(card.layout, card.size, source, { hasTitle: true, hasSubtitle: false, factLines: 0, factCount: 0 });
  const font = body(TYPE[card.layout].facts[0] * g.unit);
  return wrapFacts(card.facts.map(f => f.value), line => widthOf(ctx, line, font) <= g.text.width);
}

function geometryOf(card: ShareCard, source: Dim, lines: number): ShareGeometry {
  return shareGeometry(card.layout, card.size, source, {
    hasTitle: !!card.title, hasSubtitle: !!card.subtitle, factLines: lines, factCount: card.facts.length,
  });
}

let measuring: Ctx | null = null;
/** Where everything goes, for the size line and for dragging. */
export function cardGeometry(card: ShareCard, source: Dim): ShareGeometry {
  measuring ??= document.createElement('canvas').getContext('2d');
  return geometryOf(card, source, measuring ? factLines(measuring, card, source).length : 1);
}

/** A long name is set smaller, down to 60 percent, and then cut with an ellipsis. */
function fitted(ctx: Ctx, text: string, font: Font, room: number): { text: string; font: Font } {
  const natural = widthOf(ctx, text, font);
  if (natural <= room || natural <= 0) return { text, font };
  const small = { ...font, size: font.size * Math.max(0.6, (room / natural) * 0.995) };
  if (widthOf(ctx, text, small) <= room) return { text, font: small };
  const chars = [...text];
  while (chars.length > 1 && widthOf(ctx, `${chars.join('').trimEnd()}…`, small) > room) chars.pop();
  return { text: `${chars.join('').trimEnd()}…`, font: small };
}

/** `top` and `height` are the line's own box; the baseline sits inside it as the shared rules say. */
function write(ctx: Ctx, text: string, font: Font, color: string, x: number, top: number, height: number) {
  ctx.font = css(font);
  ctx.fillStyle = color;
  ctx.fillText(text, x, top + height * BASELINE);
}

function writeBrand(ctx: Ctx, right: number, top: number, height: number, u: number): number {
  const font = display(BRAND_SIZE * u);
  const first = widthOf(ctx, 'Neb', font), whole = first + widthOf(ctx, 'ulis', font);
  write(ctx, 'Neb', font, '#FFFFFF', right - whole, top, height);
  write(ctx, 'ulis', font, AMBER, right - whole + first, top, height);
  return whole;
}

function drawCaption(ctx: Ctx, card: ShareCard, lines: string[], g: ShareGeometry) {
  const t = TYPE.caption, u = g.unit;
  let y = g.text.y;
  const add = (text: string, font: Font, height: number, alpha: number) => {
    const fit = fitted(ctx, text, font, g.text.width);
    write(ctx, fit.text, fit.font, `rgba(${WHITE}, ${alpha})`, g.text.x, y, height * u);
    y += height * u;
  };
  if (card.title) add(card.title, display(t.title[0] * u), t.title[1], 1);
  if (card.subtitle) add(card.subtitle, body(t.subtitle[0] * u), t.subtitle[1], 0.88);
  for (const line of lines) add(line, body(t.facts[0] * u), t.facts[1], 0.78);
  if (card.showBrand) {
    // A picture can be bright up here, so the name carries a soft shadow of its own.
    ctx.save();
    ctx.shadowColor = 'rgba(0, 0, 0, 0.7)';
    ctx.shadowBlur = 10 * u * ctx.getTransform().a;
    writeBrand(ctx, g.canvas.width - 60 * u, 48 * u, 60 * u, u);
    ctx.restore();
  }
}

function drawPrint(ctx: Ctx, card: ShareCard, lines: string[], g: ShareGeometry) {
  const t = TYPE.print, u = g.unit;
  let y = g.text.y;
  const add = (text: string, font: Font, height: number, alpha: number) => {
    const fit = fitted(ctx, text, font, g.text.width);
    const x = g.text.x + (g.text.width - widthOf(ctx, fit.text, fit.font)) / 2;
    write(ctx, fit.text, fit.font, `rgba(${INK}, ${alpha})`, x, y, height * u);
    y += height * u;
  };
  if (card.title) add(card.title, display(t.title[0] * u), t.title[1], 1);
  if (card.subtitle) add(card.subtitle, body(t.subtitle[0] * u), t.subtitle[1], 0.85);
  for (const line of lines) add(line, body(t.facts[0] * u), t.facts[1], 0.7);
}

function drawDetails(ctx: Ctx, card: ShareCard, g: ShareGeometry) {
  const t = TYPE.details, u = g.unit;
  let y = g.text.y;
  if (card.title) {
    let room = g.text.width;
    if (card.showBrand) room -= writeBrand(ctx, g.text.x + g.text.width, y, t.title[1] * u, u) + 32 * u;
    const fit = fitted(ctx, card.title, display(t.title[0] * u), room);
    write(ctx, fit.text, fit.font, '#FFFFFF', g.text.x, y, t.title[1] * u);
    y += t.title[1] * u;
  }
  if (card.subtitle) {
    const fit = fitted(ctx, card.subtitle, body(t.subtitle[0] * u), g.text.width);
    write(ctx, fit.text, fit.font, `rgba(${WHITE}, 0.85)`, g.text.x, y, t.subtitle[1] * u);
    y += t.subtitle[1] * u;
  }
  if (g.columns < 1) return;
  y += 32 * u;
  const gap = 36 * u, column = (g.text.width - gap * (g.columns - 1)) / g.columns;
  const row = (t.label[1] + t.value[1] + DETAILS_ROW_GAP) * u;
  card.facts.forEach((fact, i) => {
    const x = g.text.x + (i % g.columns) * (column + gap), top = y + Math.floor(i / g.columns) * row;
    const label = fitted(ctx, fact.label, body(t.label[0] * u), column);
    write(ctx, label.text, label.font, CARD_LABEL, x, top, t.label[1] * u);
    const value = fitted(ctx, fact.value, body(t.value[0] * u, 600), column);
    write(ctx, value.text, value.font, '#FFFFFF', x, top + t.label[1] * u, t.value[1] * u);
  });
}

/** Canvas text falls back to a system font without a word when the face has not been fetched yet. */
export async function loadShareFonts(): Promise<void> {
  try {
    await Promise.all([`700 64px ${DISPLAY}`, `400 32px ${BODY}`, `600 32px ${BODY}`].map(f => document.fonts.load(f)));
  } catch { /* the system font is legible too */ }
}

/** Draws the card. `maxPixel` draws the same thing smaller, for the preview; `source` is the full picture's size when `picture` is a reduced copy. */
export function renderShareCard(card: ShareCard, picture: SharePicture, source: Dim, maxPixel = Infinity): HTMLCanvasElement {
  const canvas = document.createElement('canvas');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('This browser cannot draw the picture');
  const lines = factLines(ctx, card, source);
  const g = geometryOf(card, source, lines.length);
  const { width: w, height: h } = g.canvas;
  const k = Math.min(1, maxPixel / Math.max(w, h), Math.sqrt(MAX_CANVAS_PIXELS / (w * h)));
  canvas.width = Math.max(1, Math.round(w * k));
  canvas.height = Math.max(1, Math.round(h * k));
  ctx.scale(canvas.width / w, canvas.height / h);
  ctx.imageSmoothingQuality = 'high';
  ctx.fillStyle = card.layout === 'print' ? PAPER : card.layout === 'details' ? CARD : '#000000';
  ctx.fillRect(0, 0, w, h);

  const crop = coverCrop(source, g.picture, card.focus);
  const s = picture.width / source.width;
  ctx.drawImage(picture, crop.x * s, crop.y * s, crop.width * s, crop.height * s, g.picture.x, g.picture.y, g.picture.width, g.picture.height);

  if (g.fadeTop !== null) {
    const fade = ctx.createLinearGradient(0, g.fadeTop, 0, h);
    fade.addColorStop(0, 'rgba(0, 0, 0, 0)');
    fade.addColorStop(1, 'rgba(0, 0, 0, 0.82)');
    ctx.fillStyle = fade;
    ctx.fillRect(0, g.fadeTop, w, h - g.fadeTop);
  }
  if (card.layout === 'caption') drawCaption(ctx, card, lines, g);
  else if (card.layout === 'print') drawPrint(ctx, card, lines, g);
  else if (card.layout === 'details') drawDetails(ctx, card, g);
  return canvas;
}

/** Writes the print resolution into a JPEG a canvas made, which always says 72 or 96. Anything unexpected is left as it is. */
export function withDpi(jpeg: Uint8Array<ArrayBuffer>, dpi: number): Uint8Array<ArrayBuffer> {
  const isJfif = jpeg.length > 18 && jpeg[0] === 0xff && jpeg[1] === 0xd8 && jpeg[2] === 0xff && jpeg[3] === 0xe0
    && String.fromCharCode(...jpeg.slice(6, 10)) === 'JFIF';
  if (!isJfif) return jpeg;
  const out = jpeg.slice();
  const n = Math.round(dpi);
  out[13] = 1;
  out[14] = out[16] = n >> 8;
  out[15] = out[17] = n & 0xff;
  return out;
}

export async function shareCardJpeg(card: ShareCard, picture: SharePicture, source: Dim): Promise<Blob> {
  const canvas = renderShareCard(card, picture, source);
  const blob = await canvasToBlob(canvas, 'image/jpeg', 0.94);
  if (!isPaper(card.size)) return blob;
  // A sheet drawn under the canvas limit has fewer pixels, so it needs a lower figure to print at its real size.
  const dpi = PRINT_DPI * canvas.width / cardGeometry(card, source).canvas.width;
  return new Blob([withDpi(new Uint8Array(await blob.arrayBuffer()), dpi)], { type: 'image/jpeg' });
}
